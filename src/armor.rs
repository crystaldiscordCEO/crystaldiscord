use super::{App, Event};
use crate::address;
use crate::bundle::{self, Pact, Reply};
use crate::page::{self, Armor};
use crate::shield::{self, Shield};
use serde_json::{Value, json};
use std::path::PathBuf;
use std::time::{Duration, Instant};
use wry::{Rect, WebView, WebViewBuilder};

const PATIENCE: Duration = Duration::from_secs(8);
const QUIET: Duration = Duration::from_secs(20);
const ANSWER: Duration = Duration::from_millis(300);
const RELOAD: Duration = Duration::from_secs(3);

struct Courier {
    view: WebView,
    ready: bool,
    queue: Vec<String>,
    used: Instant,
}

struct Asked {
    id: u64,
    url: String,
    background: bool,
    until: Instant,
}

enum Errand {
    Wishes(String),
    Update,
}

#[derive(Default)]
pub struct Guard {
    pub folder: Option<PathBuf>,
    pub rules: u64,
    pact: Pact,
    since: Option<Instant>,
    courier: Option<Courier>,
    errands: Vec<(u64, Errand)>,
    asked: Vec<Asked>,
    letters: u64,
    reload: Option<(u64, Instant)>,
}

impl Guard {
    pub fn new(folder: Option<PathBuf>, pact: Pact) -> Self {
        Self { folder, pact, ..Default::default() }
    }
}

impl App {
    pub(super) fn arm(&mut self) {
        if self.guard.since.is_some() {
            return;
        }
        let Some(folder) = self.guard.folder.clone() else { return };
        self.guard.rules = bundle::rules(&folder);
        self.guard.since = Some(Instant::now());
        #[cfg(windows)]
        if let Some(ui) = &self.ui {
            let proxy = self.proxy.clone();
            let started = crate::win::ensure_extension(ui, &folder, bundle::ID, !self.guard.pact.settled(), move |result| {
                let _ = proxy.send_event(Event::Armed(result));
            });
            if let Err(error) = started {
                self.armed(Err(error.message()));
            }
        }
    }

    pub(super) fn armed(&mut self, result: Result<bool, String>) {
        match result {
            Ok(installed) => {
                if installed && self.shared.armor.get() == Armor::On {
                    self.renew_ui();
                }
                self.guard.pact.settle();
                self.guard.pact.save(&self.disk);
                if !self.tell_wishes() {
                    self.covered();
                }
                self.refresh_extensions();
            }
            Err(text) => {
                self.log(&format!("Crystal Shield: {text}"));
                self.disarm();
            }
        }
    }

    fn covered(&mut self) {
        self.guard.since = None;
        if self.shared.armor.replace(Armor::On) == Armor::Arming {
            self.renew_ui();
        }
        self.dirty = true;
    }

    fn renew_ui(&mut self) {
        self.close_popup();
        self.popup = None;
        self.ready = false;
        if let Some(ui) = &self.ui {
            let _ = ui.reload();
        }
    }

    fn disarm(&mut self) {
        self.guard.since = None;
        self.guard.folder = None;
        self.guard.courier = None;
        self.guard.errands.clear();
        self.guard.pact.sum.clear();
        self.guard.pact.told.clear();
        self.guard.pact.save(&self.disk);
        let waited = self.shared.armor.replace(Armor::Plain) == Armor::Arming;
        self.shared.shield.borrow_mut().load(&self.disk.dir);
        if shield::stale(&self.disk.dir) {
            self.update_filters();
        }
        self.dirty = true;
        if waited {
            self.renew_ui();
        }
    }

    pub(super) fn tell_wishes(&mut self) -> bool {
        if self.guard.folder.is_none() || self.shared.armor.get() == Armor::Plain {
            return false;
        }
        let wishes = bundle::wishes(&self.shared.settings.borrow(), &self.guard.pact.key);
        let text = wishes.to_string();
        self.guard.pact.told != text && self.send_letter(json!({ "kind": "change", "patch": wishes }), Errand::Wishes(text))
    }

    pub(super) fn refresh_armor(&mut self) {
        if self.send_letter(json!({ "kind": "update" }), Errand::Update) {
            self.toast("Проверяю фильтры", "");
        }
    }

    fn send_letter(&mut self, message: Value, errand: Errand) -> bool {
        if self.guard.courier.is_none() {
            match self.hire() {
                Ok(view) => self.guard.courier = Some(Courier { view, ready: false, queue: Vec::new(), used: Instant::now() }),
                Err(error) => {
                    self.log(&format!("Crystal Shield: {error}"));
                    return false;
                }
            }
        }
        let Some(courier) = &mut self.guard.courier else { return false };
        self.guard.letters += 1;
        let script = format!("bridge({})", json!({ "id": self.guard.letters, "message": message }));
        self.guard.errands.push((self.guard.letters, errand));
        courier.used = Instant::now();
        if courier.ready {
            let _ = courier.view.evaluate_script(&script);
        } else {
            courier.queue.push(script);
        }
        true
    }

    fn hire(&mut self) -> wry::Result<WebView> {
        let proxy = self.proxy.clone();
        let builder = WebViewBuilder::new_with_web_context(&mut self.context)
            .with_bounds(Rect::default())
            .with_visible(false)
            .with_focused(false)
            .with_url(bundle::address("bridge.html"))
            .with_ipc_handler(move |message| {
                let _ = proxy.send_event(Event::Courier(message.into_body()));
            });
        #[cfg(windows)]
        let builder = {
            use wry::{WebViewBuilderExtWindows, WebViewExtWindows};
            match &self.ui {
                Some(ui) => builder.with_environment(ui.environment()),
                None => builder,
            }
        };
        page::place(
            builder,
            &self.window,
            #[cfg(target_os = "linux")]
            &self.fixed,
        )
    }

    pub(super) fn courier_said(&mut self, text: &str) {
        let Ok(reply) = serde_json::from_str::<Reply>(text) else { return };
        if reply.ready {
            if let Some(courier) = &mut self.guard.courier {
                courier.ready = true;
                for script in std::mem::take(&mut courier.queue) {
                    let _ = courier.view.evaluate_script(&script);
                }
            }
            return;
        }
        let Some(at) = self.guard.errands.iter().position(|(id, _)| *id == reply.id) else { return };
        match self.guard.errands.remove(at).1 {
            Errand::Wishes(text) => {
                if !reply.result.is_null() {
                    self.guard.pact.told = text;
                    self.guard.pact.save(&self.disk);
                }
                self.covered();
                if let Some((id, _)) = self.guard.reload.take() {
                    self.reload_tab(id);
                }
            }
            Errand::Update => {
                let text = match reply.result["state"].as_str() {
                    Some("updated") => "Фильтры обновлены",
                    Some("fresh") => "Фильтры уже самые свежие",
                    _ => "Не получилось обновить фильтры. Попробуй позже",
                };
                self.toast(text, "");
            }
        }
    }

    pub(super) fn reload_when_told(&mut self) {
        if self.guard.errands.iter().any(|(_, errand)| matches!(errand, Errand::Wishes(_))) {
            self.guard.reload = Some((self.tabs.active, Instant::now() + RELOAD));
        } else {
            self.reload_tab(self.tabs.active);
        }
    }

    fn reload_tab(&mut self, id: u64) {
        if let Some(view) = self.views.get(&id) {
            let _ = view.reload();
        } else if id == self.tabs.active {
            self.show();
        }
    }

    pub(super) fn ask_about(&mut self, id: u64, url: &str, background: bool) -> bool {
        if self.shared.armor.get() != Armor::On || !address::is_web(url) {
            return false;
        }
        let Some(from) = self.tabs.list.iter().find(|t| t.id == id).map(|t| t.url.clone()) else { return false };
        if address::host(&from) == address::host(url) || !Shield::guards(&self.shared.settings.borrow(), &from) {
            return false;
        }
        self.guard.letters += 1;
        let number = self.guard.letters;
        #[cfg(windows)]
        {
            let message = json!({ "crystalShield": { "popup": number, "url": url } }).to_string();
            if !self.views.get(&id).is_some_and(|view| crate::win::post(view, &message).is_ok()) {
                return false;
            }
        }
        self.guard.asked.push(Asked { id: number, url: url.into(), background, until: Instant::now() + ANSWER });
        true
    }

    pub(super) fn verdict(&mut self, popup: u64, ad: bool) {
        let Some(at) = self.guard.asked.iter().position(|a| a.id == popup) else { return };
        let asked = self.guard.asked.remove(at);
        if !ad {
            self.open(&asked.url, asked.background);
        }
    }

    pub(super) fn deadline(&self) -> Option<Instant> {
        let patience = self.guard.since.map(|since| since + PATIENCE);
        let reload = self.guard.reload.map(|(_, at)| at);
        let asked = self.guard.asked.iter().map(|a| a.until).min();
        [patience, reload, asked].into_iter().flatten().min()
    }

    pub(super) fn keep_time(&mut self) {
        let now = Instant::now();
        if self.guard.since.is_some_and(|since| now >= since + PATIENCE) {
            self.log("Crystal Shield: браузер не ответил");
            self.disarm();
        }
        if let Some((id, _)) = self.guard.reload.filter(|(_, at)| now >= *at) {
            self.guard.reload = None;
            self.reload_tab(id);
        }
        while let Some(at) = self.guard.asked.iter().position(|a| now >= a.until) {
            let asked = self.guard.asked.remove(at);
            self.open(&asked.url, asked.background);
        }
    }

    pub(super) fn rest_courier(&mut self) {
        let idle = self.guard.courier.as_ref().is_some_and(|c| c.used.elapsed() > QUIET);
        if idle && self.guard.errands.is_empty() {
            self.guard.courier = None;
        }
    }

    pub(super) fn dismiss_courier(&mut self) {
        self.guard.courier = None;
    }

    pub(super) fn drop_twins(&mut self, list: &[(String, String, bool)]) {
        if self.guard.folder.is_none() {
            return;
        }
        for (id, name, _) in list {
            if name == "Crystal Shield" && id != bundle::ID {
                self.switch_extension(id, None);
                if self.registry.remove(id).is_some() {
                    self.disk.save("extensions.json", &self.registry);
                }
            }
        }
    }
}
