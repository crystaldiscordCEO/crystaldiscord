#[path = "armor.rs"]
mod armor;

use crate::address::{self, ENGINES, SERVICES};
use crate::bundle;
use crate::extensions::{self, Extension, Known, Registry};
use crate::import;
use crate::socks;
use crate::tunnel;
use crate::vpn;
use crate::keys::{self, Action};
use crate::page::{self, Armor, Download, Host, Note, Shared};
use crate::shield::{self, Shield};
use crate::store::{Bookmark, Disk, TabSet, Library, Session, Settings, now};
use crate::system;
use crate::tabs::{Saved, Tabs};
use serde::Deserialize;
use serde_json::{Value, json};
use std::borrow::Cow;
use std::cell::{Cell, RefCell};
use std::collections::HashMap;
use std::path::PathBuf;
use std::rc::Rc;
use std::time::{Duration, Instant};
use tao::dpi::{LogicalPosition, LogicalSize};
use tao::event::{Event as TaoEvent, WindowEvent};
use tao::event_loop::{ControlFlow, EventLoopBuilder, EventLoopProxy};
use tao::window::{Fullscreen, ResizeDirection, Window, WindowBuilder};
use wry::{Rect, WebContext, WebView, WebViewBuilder};

pub type Proxy = EventLoopProxy<Event>;

const AI: u64 = 0;
const TICK: Duration = Duration::from_secs(5);
const REST: &str = "(()=>{const t=[...document.querySelectorAll('input,textarea')].some(e=>!['hidden','checkbox','radio','submit','button','search'].includes(e.type)&&e.value!==e.defaultValue&&e.value.length>2)||[...document.querySelectorAll('[contenteditable=true]')].some(e=>e.textContent.trim().length>2);return [scrollX,scrollY,t?1:0]})()";

#[derive(Debug)]
pub enum Event {
    Ui(String),
    Page(u64, Note),
    Key(Action),
    Filters(bool),
    Wake,
    Extension(Result<PathBuf, String>),
    Installed(Result<(String, Known), String>),
    Extensions(Vec<(String, String, bool)>),
    ExtensionsChanged,
    Armed(Result<bool, String>),
    Courier(String),
    Sources(Vec<import::Source>),
    Shot(Result<PathBuf, String>),
    Imported { id: String, name: String, data: import::Imported },
    Vpn,
    VpnProfile(Result<vpn::Profile, String>),
    Suggested { text: String, list: Vec<String> },
    Update(Result<Option<(crate::update::Release, PathBuf)>, String>),
}

#[derive(Deserialize, Clone, Copy, Debug)]
struct Slot {
    x: f64,
    y: f64,
    w: f64,
    h: f64,
}

impl Slot {
    fn rect(self) -> Rect {
        Rect {
            position: LogicalPosition::new(self.x, self.y).into(),
            size: LogicalSize::new(self.w.max(1.0), self.h.max(1.0)).into(),
        }
    }
}

#[derive(Deserialize, Debug)]
#[serde(tag = "cmd", rename_all = "camelCase")]
enum Command {
    Ready,
    Layout { page: Slot, ai: Option<Slot> },
    Go { text: String },
    Open { url: String, background: bool },
    NewTab,
    Close { id: u64 },
    CloseOthers { id: u64 },
    Activate { id: u64 },
    Duplicate { id: u64 },
    Move { id: u64, to: usize },
    Awake { id: u64 },
    Mute { id: u64 },
    Back,
    Forward,
    Reload,
    Stop,
    Key { code: u32 },
    Suggest { text: String },
    Data { kind: String, text: String },
    Bookmark { url: String, title: String },
    Forget { url: String },
    ForgetAll,
    Ai,
    Ask { text: String },
    Shield,
    Filters,
    Settings { value: Settings },
    Cancel { id: u64 },
    Reveal { id: u64 },
    OpenFile { id: u64 },
    ConfirmDownload,
    Update,
    Startup { on: bool },
    Incognito { url: Option<String> },
    Memory,
    CheckUpdates,
    Log { text: String },
    DefaultBrowser,
    FocusPage,
    Popup { kind: String, rect: Slot, data: Value, focus: bool },
    PopupReady,
    PopupSize { h: f64 },
    PopupClose,
    Minimize,
    Maximize,
    Quit,
    Drag,
    Resize { edge: String },
    Pin { id: u64 },
    Tile { text: String },
    Untile { url: String },
    Model { id: String },
    ExtensionAdd { link: String },
    ExtensionFolder,
    ExtensionSwitch { id: String, on: bool },
    ExtensionRemove { id: String },
    ExtensionOpen { id: String },
    ShieldOptions,
    Sources,
    Import { id: String, name: String, bookmarks: bool, history: bool },
    FinishWelcome,
    ForgetBookmarks,
    ClearSiteData,
    Wallpaper { data: String },
    WallpaperRemove,
    ResetLook,
    Palette { text: String },
    Run { id: String, #[serde(default)] arg: String },
    NotesGet,
    NotesSet { key: String, text: String },
    RevealShot,
    VpnToggle,
    VpnWarp,
    VpnImport { text: String },
    VpnRemove,
    Restart,
    OpenVpn,
}

struct Popup {
    view: WebView,
    ready: bool,
    open: bool,
    rect: Slot,
    focus: bool,
    script: String,
}

#[derive(Default)]
struct Updates {
    ready: Option<(crate::update::Release, PathBuf)>,
    checked: Option<Instant>,
    busy: bool,
    manual: bool,
    applied: bool,
    error: String,
}

#[derive(Default)]
struct Vpn {
    stored: vpn::Stored,
    relay: Option<socks::Relay>,
    tunnel: Option<tunnel::Tunnel>,
    busy: bool,
    error: String,
    restart: bool,
    tried: Option<Instant>,
    shared: Option<u16>,
}

struct App {
    guard: armor::Guard,
    vpn: Vpn,
    updates: Updates,
    born: Instant,
    startup: Option<bool>,
    startup_seen: Instant,
    memory: Option<(u64, u32)>,
    deferred: bool,
    folded: bool,
    private: bool,
    section: Option<&'static str>,
    popup: Option<Popup>,
    quit: bool,
    registry: Registry,
    extensions: Vec<Extension>,
    extension_note: String,
    imports: std::collections::BTreeMap<String, Value>,
    exposed: Exposed,
    notice: String,
    notes: std::collections::BTreeMap<String, String>,
    sets: Vec<TabSet>,
    focus: bool,
    notes_open: bool,
    toast: Value,
    toast_id: u64,
    suggester: Option<std::sync::mpsc::Sender<(String, String)>>,
    last_shot: Option<PathBuf>,
    window: Window,
    context: WebContext,
    proxy: Proxy,
    shared: Rc<Shared>,
    disk: Disk,
    library: Library,
    tabs: Tabs,
    ui: Option<WebView>,
    views: HashMap<u64, WebView>,
    lingering: Vec<(u64, WebView)>,
    downloads: Vec<Download>,
    stalls: HashMap<u64, (Instant, i64, bool)>,
    last_flush: Instant,
    wake: Option<Instant>,
    pulse: Instant,
    slot: Slot,
    ai_slot: Option<Slot>,
    ai: bool,
    ready: bool,
    fullscreen: bool,
    element_fullscreen: bool,
    building: bool,
    filters_failed: bool,
    dirty: bool,
    unsaved: bool,
    unsaved_library: bool,
    #[cfg(target_os = "linux")]
    fixed: gtk::Fixed,
}

fn asset(path: &str) -> (&'static str, &'static [u8]) {
    match path {
        "/style.css" => ("text/css; charset=utf-8", include_bytes!("../ui/style.css")),
        "/popup.html" => ("text/html; charset=utf-8", include_bytes!("../ui/popup.html")),
        "/popup.js" => ("text/javascript; charset=utf-8", include_bytes!("../ui/popup.js")),
        "/app.js" => ("text/javascript; charset=utf-8", include_bytes!("../ui/app.js")),
        "/icon.svg" => ("image/svg+xml", include_bytes!("../assets/icon.svg")),
        _ => ("text/html; charset=utf-8", include_bytes!("../ui/index.html")),
    }
}

#[derive(Default)]
struct Served {
    css: String,
    wallpaper: String,
}

type Exposed = std::sync::Arc<std::sync::Mutex<Served>>;

fn serve(exposed: &Exposed, dir: &std::path::Path, path: &str) -> wry::http::Response<Cow<'static, [u8]>> {
    let reply = |kind: &str, body: Cow<'static, [u8]>| {
        wry::http::Response::builder()
            .header("Content-Type", kind)
            .header("Cache-Control", "no-store")
            .body(body)
            .unwrap_or_default()
    };
    match path {
        "/user.css" => {
            let css = exposed.lock().map(|e| e.css.clone()).unwrap_or_default();
            reply("text/css; charset=utf-8", Cow::Owned(css.into_bytes()))
        }
        "/wallpaper" => {
            let kind = exposed.lock().map(|e| e.wallpaper.clone()).unwrap_or_default();
            match std::fs::read(dir.join("wallpaper")) {
                Ok(bytes) if !kind.is_empty() => reply(&kind, Cow::Owned(bytes)),
                _ => wry::http::Response::builder().status(404).body(Cow::Borrowed(&b""[..])).unwrap_or_default(),
            }
        }
        _ => {
            let (kind, body) = asset(path);
            reply(kind, Cow::Borrowed(body))
        }
    }
}

fn own(url: &str) -> bool {
    url.starts_with("crystal://localhost") || url.starts_with("http://crystal.localhost/")
}

impl App {
    fn toast(&mut self, text: impl Into<String>, action: &str) {
        self.toast_id += 1;
        self.toast = json!({ "id": self.toast_id, "text": text.into(), "action": action });
        self.dirty = true;
    }

    fn tell_popup(&self, script: String) {
        if let Some(popup) = self.popup.as_ref().filter(|p| p.open && p.ready) {
            let _ = popup.view.evaluate_script(&script);
        }
    }

    fn palette(&self, text: &str) -> Value {
        let words: Vec<String> = text.to_lowercase().split_whitespace().map(Into::into).collect();
        let fits = |hay: String| words.iter().all(|w| hay.contains(w.as_str()));
        let tabs: Vec<Value> = self
            .tabs
            .list
            .iter()
            .filter(|t| fits(format!("{} {}", t.title, t.url).to_lowercase()))
            .take(8)
            .map(|t| json!({ "id": t.id, "title": t.title, "url": t.url, "icon": t.icon, "active": t.id == self.tabs.active }))
            .collect();
        let sets: Vec<Value> = self
            .sets
            .iter()
            .filter(|s| fits(s.name.to_lowercase()))
            .take(8)
            .map(|s| json!({ "name": s.name, "count": s.tabs.len() }))
            .collect();
        let sites = if words.is_empty() { json!([]) } else { json!(self.library.suggest(text, 6)) };
        json!({ "text": text, "tabs": tabs, "sets": sets, "sites": sites })
    }

    fn open_set(&mut self, name: &str) {
        let Some(set) = self.sets.iter().find(|s| s.name == name).cloned() else { return };
        let mut first = None;
        for mut saved in set.tabs {
            saved.awake = false;
            let id = self.tabs.open(saved, None, false);
            first.get_or_insert(id);
        }
        if let Some(id) = first {
            self.tabs.activate(id);
            self.show();
        }
        self.unsaved = true;
        self.toast(format!("Открыт набор «{name}»"), "");
    }

    fn screenshot(&mut self) {
        #[cfg(windows)]
        {
            let Some(view) = self.view() else {
                return self.toast("Снимок делается со страницы сайта", "");
            };
            let host = address::host(&self.tabs.current().url);
            let folder = crate::win::pictures().unwrap_or_else(|| self.disk.dir.clone()).join("Crystal");
            let _ = std::fs::create_dir_all(&folder);
            let name = if host.is_empty() { "Снимок".to_string() } else { host };
            let path = folder.join(format!("{name} {}.png", crate::win::stamp()));
            let (proxy, target) = (self.proxy.clone(), path.clone());
            let started = crate::win::capture(view, &path, move |ok| {
                let result = if ok { Ok(target) } else { Err("Не получилось сохранить снимок".into()) };
                let _ = proxy.send_event(Event::Shot(result));
            });
            if started.is_err() {
                self.toast("Не получилось сделать снимок", "");
            }
        }
        #[cfg(not(windows))]
        self.toast("Снимок страницы работает в Windows", "");
    }

    fn toggle_notes(&mut self) {
        self.notes_open = !self.notes_open;
        if self.notes_open && self.ai {
            self.set_ai(false);
        }
        self.dirty = true;
    }

    fn vpn_start(&mut self) {
        self.vpn.tried = Some(Instant::now());
        self.vpn.tunnel = None;
        let Some(relay) = &self.vpn.relay else {
            self.vpn.restart = true;
            self.dirty = true;
            return;
        };
        relay.route.tunnel.store(true, std::sync::atomic::Ordering::SeqCst);
        *relay.route.engine.lock().unwrap_or_else(|e| e.into_inner()) = None;
        let Some(profile) = &self.vpn.stored.profile else { return };
        let started = profile.peer().and_then(|peer| {
            let proxy = self.proxy.clone();
            tunnel::start(peer, move || {
                let _ = proxy.send_event(Event::Vpn);
            })
        });
        match started {
            Ok(engine) => {
                *relay.route.engine.lock().unwrap_or_else(|e| e.into_inner()) = Some(engine.control.clone());
                self.vpn.tunnel = Some(engine);
                self.vpn.error.clear();
            }
            Err(text) => self.vpn.error = text,
        }
        self.dirty = true;
    }

    fn vpn_stop(&mut self) {
        if let Some(relay) = &self.vpn.relay {
            relay.route.tunnel.store(false, std::sync::atomic::Ordering::SeqCst);
            *relay.route.engine.lock().unwrap_or_else(|e| e.into_inner()) = None;
        }
        self.vpn.tunnel = None;
        self.vpn.error.clear();
        self.dirty = true;
    }

    fn vpn_use(&mut self, profile: vpn::Profile) {
        self.vpn.stored = vpn::Stored { profile: Some(profile), on: true };
        self.disk.save("vpn.json", &self.vpn.stored);
        self.vpn.error.clear();
        self.vpn_start();
        if self.vpn.relay.is_some() {
            self.toast("VPN включён", "");
        }
    }

    fn vpn_state(&self) -> Value {
        let profile = self.vpn.stored.profile.as_ref();
        let status = self.vpn.tunnel.as_ref().map(|t| t.status.lock().unwrap_or_else(|e| e.into_inner()).clone());
        let (state, text) = match (&status, self.vpn.stored.on) {
            _ if self.vpn.shared.is_some() => ("connected", "Работает через основное окно Crystal".to_string()),
            _ if self.vpn.busy => ("busy", "Получаю доступ к WARP".to_string()),
            (_, true) if self.vpn.relay.is_none() => ("restart", "Нужен перезапуск Crystal".to_string()),
            (Some(status), true) => (status.state, status.text.clone()),
            (None, true) if !self.vpn.error.is_empty() => ("failed", self.vpn.error.clone()),
            (None, true) => ("connecting", "Подключаюсь к серверу".to_string()),
            (_, false) if profile.is_some() => ("off", "Выключен".to_string()),
            _ => ("none", "Не настроен".to_string()),
        };
        json!({
            "configured": profile.is_some(),
            "kind": profile.map(|p| p.kind.clone()),
            "name": profile.map(|p| p.name.clone()),
            "host": profile.map(|p| p.host()),
            "on": self.vpn.stored.on,
            "state": state,
            "text": text,
            "sent": status.as_ref().map_or(0, |s| s.sent),
            "received": status.as_ref().map_or(0, |s| s.received),
            "busy": self.vpn.busy,
            "error": self.vpn.error,
            "restart": self.vpn.relay.is_none() && self.vpn.stored.on && profile.is_some(),
        })
    }

    fn check_updates(&mut self, manual: bool) {
        if !cfg!(windows) || self.updates.busy {
            return;
        }
        if let Some((release, _)) = &self.updates.ready {
            if manual {
                let text = format!("Crystal {} уже скачан. Перезапусти браузер, чтобы обновиться", release.version);
                self.toast(text, "update");
            }
            return;
        }
        self.updates.busy = true;
        self.updates.manual = manual;
        self.updates.checked = Some(Instant::now());
        self.updates.error.clear();
        self.dirty = true;
        let dir = self.disk.dir.join("update");
        let proxy = self.proxy.clone();
        std::thread::spawn(move || {
            let result = crate::update::check().and_then(|found| match found {
                Some(release) => crate::update::fetch(&release, &dir).map(|path| Some((release, path))),
                None => Ok(None),
            });
            let _ = proxy.send_event(Event::Update(result));
        });
    }

    fn updated(&mut self, result: Result<Option<(crate::update::Release, PathBuf)>, String>) {
        self.updates.busy = false;
        self.dirty = true;
        match result {
            Ok(Some((release, path))) => {
                let text = format!("Crystal {} готов. Нажми «Обновить» вверху или просто закрой браузер", release.version);
                self.updates.ready = Some((release, path));
                self.toast(text, "update");
            }
            Ok(None) => {
                if self.updates.manual {
                    self.toast(format!("У тебя последняя версия, Crystal {}", crate::update::VERSION), "");
                }
            }
            Err(error) => {
                if self.updates.manual {
                    self.toast(format!("Обновления не проверились: {error}"), "");
                }
                self.updates.error = error;
            }
        }
    }

    fn apply_update(&mut self, launch: bool) -> bool {
        if self.updates.applied {
            return true;
        }
        let Some((_, setup)) = &self.updates.ready else { return false };
        self.updates.applied = crate::update::apply(setup, launch);
        self.updates.applied
    }

    fn restart(&mut self) {
        let Ok(exe) = std::env::current_exe() else { return };
        self.unsaved = true;
        self.save();
        if self.apply_update(true) {
            self.quit = true;
            return;
        }
        let spawned = std::process::Command::new(exe).arg("--after").arg(std::process::id().to_string()).spawn();
        if spawned.is_ok() {
            self.quit = true;
        }
    }

    fn whole(&self) -> Slot {
        let size = self.window.inner_size().to_logical::<f64>(self.window.scale_factor());
        Slot { x: 0.0, y: 0.0, w: size.width, h: size.height }
    }

    fn create_ui(&mut self) -> wry::Result<()> {
        let whole = self.whole();
        self.ui = Some(self.panel("crystal://localhost/", whole, true)?);
        Ok(())
    }

    fn panel(&mut self, url: &str, slot: Slot, main: bool) -> wry::Result<WebView> {
        let proxy = self.proxy.clone();
        let builder = WebViewBuilder::new_with_web_context(&mut self.context)
            .with_incognito(self.private)
            .with_bounds(slot.rect())
            .with_visible(main)
            .with_focused(main)
            .with_background_color((10, 11, 13, 255))
            .with_devtools(cfg!(debug_assertions))
            .with_navigation_handler(|url| own(&url))
            .with_ipc_handler(move |message| {
                if own(&message.uri().to_string()) {
                    let _ = proxy.send_event(Event::Ui(message.into_body()));
                }
            })
            .with_url(url);
        let builder = if cfg!(windows) || self.ui.is_none() {
            let exposed = self.exposed.clone();
            let dir = self.disk.dir.clone();
            builder.with_custom_protocol("crystal".into(), move |_, request| serve(&exposed, &dir, request.uri().path()))
        } else {
            builder
        };
        #[cfg(windows)]
        let builder = {
            use wry::WebViewBuilderExtWindows;
            builder
                .with_additional_browser_args({
                    let settings = self.shared.settings.borrow();
                    page::args(settings.force_dark, settings.no_autoplay, settings.lite, self.vpn.relay.as_ref().map(|r| r.port).or(self.vpn.shared))
                })
                .with_browser_extensions_enabled(true)
                .with_browser_accelerator_keys(false)
                .with_default_context_menus(false)
                .with_theme(page::theme(&if self.private { "dark".to_string() } else { self.shared.settings.borrow().theme.clone() }))
        };
        #[cfg(windows)]
        let builder = match &self.ui {
            Some(ui) => {
                use wry::{WebViewBuilderExtWindows, WebViewExtWindows};
                builder.with_environment(ui.environment())
            }
            None => builder,
        };
        page::place(
            builder,
            &self.window,
            #[cfg(target_os = "linux")]
            &self.fixed,
        )
    }

    fn open_popup(&mut self, kind: &str, rect: Slot, data: Value, focus: bool) {
        let script = format!("popup.show({})", json!({ "kind": kind, "data": data }));
        if self.popup.is_none() {
            match self.panel("crystal://localhost/popup.html", rect, false) {
                Ok(view) => {
                    self.popup = Some(Popup {
                        view,
                        ready: false,
                        open: true,
                        rect,
                        focus,
                        script: String::new(),
                    })
                }
                Err(error) => return eprintln!("{error}"),
            }
        }
        if let Some(popup) = &mut self.popup {
            popup.rect = rect;
            popup.focus = focus;
            popup.open = true;
            if popup.ready {
                let _ = popup.view.evaluate_script(&script);
            }
            popup.script = script;
        }
    }

    fn close_popup(&mut self) {
        let Some(popup) = &mut self.popup else { return };
        if !popup.open {
            return;
        }
        popup.open = false;
        let _ = popup.view.set_visible(false);
        #[cfg(not(windows))]
        {
            self.popup = None;
        }
        self.say("crystal.popupClosed()".into());
    }

    fn refresh_extensions(&self) {
        #[cfg(windows)]
        if let Some(ui) = &self.ui {
            let proxy = self.proxy.clone();
            let _ = crate::win::list_extensions(ui, move |list| {
                let _ = proxy.send_event(Event::Extensions(list));
            });
        }
    }

    fn extension(&mut self, found: Result<PathBuf, String>) {
        let folder = match found {
            Ok(folder) => folder,
            Err(text) => {
                self.extension_note = text;
                self.dirty = true;
                return;
            }
        };
        if self.guard.folder.is_some() && bundle::is_ours(&folder) {
            self.extension_note = "Crystal Shield уже встроен в браузер, ставить его отдельно не нужно".into();
            self.dirty = true;
            return;
        }
        let Some(page) = extensions::page(&folder) else {
            self.extension_note = "В этой папке нет файла manifest.json".into();
            self.dirty = true;
            return;
        };
        #[cfg(windows)]
        if let Some(ui) = &self.ui {
            let proxy = self.proxy.clone();
            let known = Known { folder: folder.clone(), page };
            let started = crate::win::add_extension(ui, &folder, move |result| {
                let result = result.map(|id| (id, known.clone()));
                let _ = proxy.send_event(Event::Installed(result));
            });
            if let Err(error) = started {
                self.extension_note = error.message();
                self.dirty = true;
            }
        }
        #[cfg(not(windows))]
        {
            let _ = self.proxy.send_event(Event::Installed(Ok((page.clone(), Known { folder, page }))));
        }
    }

    fn switch_extension(&self, id: &str, on: Option<bool>) {
        #[cfg(windows)]
        if let Some(ui) = &self.ui {
            let proxy = self.proxy.clone();
            let _ = crate::win::switch_extension(ui, id, on, move || {
                let _ = proxy.send_event(Event::ExtensionsChanged);
            });
        }
        #[cfg(not(windows))]
        let _ = (id, on);
    }

    fn ask_engine(&mut self, text: &str) {
        let url = {
            let settings = self.shared.settings.borrow();
            if !settings.suggest || self.vpn.stored.on {
                return;
            }
            address::suggest_url(text, &settings)
        };
        let Some(url) = url else { return };
        let proxy = self.proxy.clone();
        let sender = self.suggester.get_or_insert_with(|| {
            let (sender, jobs) = std::sync::mpsc::channel::<(String, String)>();
            std::thread::spawn(move || {
                while let Ok(mut job) = jobs.recv() {
                    while let Ok(next) = jobs.try_recv() {
                        job = next;
                    }
                    let (text, url) = job;
                    let list = match system::get(&url, "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Crystal", 200_000) {
                        Ok((200, body)) => address::parse_suggestions(&body, &text),
                        _ => Vec::new(),
                    };
                    let _ = proxy.send_event(Event::Suggested { text, list });
                }
            });
            sender
        });
        let _ = sender.send((text.to_string(), url));
    }

    fn say(&self, script: String) {
        if let Some(ui) = &self.ui {
            let _ = ui.evaluate_script(&script);
        }
    }

    fn view(&self) -> Option<&WebView> {
        self.views.get(&self.tabs.active)
    }

    fn make(&mut self, id: u64, url: &str, slot: Slot) -> bool {
        #[cfg(windows)]
        let environment = {
            use wry::WebViewExtWindows;
            match &self.ui {
                Some(ui) => ui.environment(),
                None => return false,
            }
        };
        let host = Host {
            window: &self.window,
            context: &mut self.context,
            proxy: &self.proxy,
            shared: &self.shared,
            #[cfg(windows)]
            environment,
            #[cfg(target_os = "linux")]
            fixed: &self.fixed,
        };
        match page::build(host, id, url, slot.rect()) {
            Ok(view) => {
                let zoom = self.shared.settings.borrow().zoom;
                if zoom != 100 {
                    let _ = view.zoom(f64::from(zoom) / 100.0);
                }
                self.views.insert(id, view);
                true
            }
            Err(error) => {
                eprintln!("{error}");
                false
            }
        }
    }

    fn load(&mut self, id: u64, url: &str) {
        let Some(tab) = self.tabs.get(id) else { return };
        tab.url = url.to_string();
        tab.blocked = 0;
        tab.scroll = (0.0, 0.0);
        self.dirty = true;
        self.unsaved = true;
        if address::is_internal(url) {
            tab.title.clear();
            tab.icon.clear();
            self.drop_view(id);
            return;
        }
        tab.title = address::host(url);
        tab.icon.clear();
        tab.loading = true;
        if let Some(view) = self.views.get(&id) {
            let _ = view.load_url(url);
        } else if id == self.tabs.active {
            self.show();
        }
    }

    fn drop_view(&mut self, id: u64) {
        if let Some(view) = self.views.remove(&id) {
            #[cfg(windows)]
            crate::win::forget_script(&view);
            if self.downloading(id) {
                let _ = view.set_visible(false);
                self.lingering.push((id, view));
            }
        }
        if let Some(tab) = self.tabs.get(id) {
            tab.rest();
        }
        self.dirty = true;
    }

    fn downloading(&self, id: u64) -> bool {
        self.downloads.iter().any(|d| d.tab == id && d.state == "active")
    }

    fn incognito(&mut self, url: Option<&str>) {
        if !system::open_incognito(url) {
            self.toast("Не удалось открыть окно инкогнито", "");
        }
    }

    fn measure(&mut self) {
        #[cfg(windows)]
        if let Some(ui) = &self.ui {
            self.memory = crate::win::memory(ui);
        }
    }

    fn folding(&mut self) {
        let minimized = self.window.is_minimized();
        if minimized && !self.folded {
            self.folded = true;
            for view in self.views.values() {
                lighten(view, true);
            }
        } else if !minimized && (self.folded || self.deferred) {
            self.folded = false;
            self.deferred = false;
            self.show();
        }
    }

    fn show(&mut self) {
        if !self.ready {
            return;
        }
        if self.shared.armor.get() == Armor::Arming {
            self.dirty = true;
            return;
        }
        if self.deferred && self.window.is_minimized() {
            for view in self.views.values() {
                let _ = view.set_visible(false);
            }
            return;
        }
        self.deferred = false;
        let id = self.tabs.active;
        for (other, view) in &self.views {
            if *other != id && *other != AI {
                let _ = view.set_visible(false);
                lighten(view, true);
            }
        }
        self.close_popup();
        let url = self.tabs.current().url.clone();
        if !address::is_internal(&url) {
            let slot = self.slot;
            if let Some(view) = self.views.get(&id) {
                let _ = view.set_bounds(slot.rect());
                let _ = view.set_visible(true);
                lighten(view, false);
                let _ = view.focus();
            } else if self.make(id, &url, slot) {
                if let Some(tab) = self.tabs.get(id) {
                    tab.live = true;
                    tab.loading = true;
                }
                if let Some(view) = self.views.get(&id) {
                    let _ = view.focus();
                }
            }
        }
        let title = match self.tabs.current().title.as_str() {
            "" => "Crystal".to_string(),
            title => format!("{title} - Crystal"),
        };
        self.window.set_title(&title);
        self.dirty = true;
        self.unsaved = true;
    }

    fn open(&mut self, url: &str, background: bool) {
        let saved = Saved {
            url: url.into(),
            title: address::host(url),
            ..Default::default()
        };
        let after = (!url.is_empty()).then_some(self.tabs.active);
        self.tabs.open(saved, after, !background);
        self.show();
        if url.is_empty() {
            self.focus_address();
        }
    }

    fn page(&mut self, name: &str) {
        let url = format!("crystal:{name}");
        if let Some(tab) = self.tabs.list.iter().find(|t| t.url == url) {
            let id = tab.id;
            self.tabs.activate(id);
            self.show();
        } else if self.tabs.current().url.is_empty() {
            self.load(self.tabs.active, &url);
        } else {
            self.open(&url, false);
        }
        if let Some(ui) = &self.ui {
            let _ = ui.focus();
        }
    }

    fn focus_address(&self) {
        if let Some(ui) = &self.ui {
            let _ = ui.focus();
        }
        self.say("crystal.focus()".into());
    }

    fn close(&mut self, id: u64) {
        if self.element_fullscreen && id == self.tabs.active {
            self.set_fullscreen(false, false);
        }
        self.drop_view(id);
        self.tabs.close(id);
        self.show();
    }

    fn set_ai(&mut self, open: bool) {
        self.ai = open;
        self.dirty = true;
        if !open {
            self.ai_slot = None;
            self.drop_view(AI);
            if let Some(view) = self.view() {
                let _ = view.focus();
            }
        }
    }

    fn ask(&mut self, text: &str) {
        let url = address::ai_url(text, &self.shared.settings.borrow());
        self.ai = true;
        self.notes_open = false;
        self.dirty = true;
        if let Some(view) = self.views.get(&AI) {
            let _ = view.load_url(&url);
            let _ = view.focus();
        } else {
            let slot = self.ai_slot.unwrap_or(Slot { x: 0.0, y: 0.0, w: 1.0, h: 1.0 });
            if self.make(AI, &url, slot) {
                if let Some(view) = self.views.get(&AI) {
                    let _ = view.focus();
                }
            } else {
                self.ai = false;
            }
        }
    }

    fn set_fullscreen(&mut self, on: bool, element: bool) {
        self.fullscreen = on;
        self.element_fullscreen = on && element;
        self.window.set_fullscreen(on.then_some(Fullscreen::Borderless(None)));
        self.dirty = true;
    }

    fn key(&mut self, action: Action) {
        match action {
            Action::NewTab => self.open("", false),
            Action::CloseTab => self.close(self.tabs.active),
            Action::Reopen => {
                if self.tabs.reopen().is_some() {
                    self.show();
                }
            }
            Action::Next | Action::Previous => {
                let id = self.tabs.step(if action == Action::Next { 1 } else { -1 });
                self.select(id);
            }
            Action::Select(at) => {
                if let Some(tab) = self.tabs.list.get(at) {
                    self.select(tab.id);
                }
            }
            Action::Last => {
                if let Some(tab) = self.tabs.list.last() {
                    self.select(tab.id);
                }
            }
            Action::Address => self.focus_address(),
            Action::Ai if self.ai => self.set_ai(false),
            Action::Ai => self.ask(""),
            Action::Bookmark => {
                let tab = self.tabs.current();
                let (url, title) = (tab.url.clone(), tab.title.clone());
                self.library.toggle_bookmark(&url, &title);
                self.unsaved_library = true;
                self.dirty = true;
            }
            Action::History => self.page("history"),
            Action::Downloads => self.page("downloads"),
            Action::Bookmarks => self.page("bookmarks"),
            Action::Settings => self.page("settings"),
            Action::Mute => self.mute(self.tabs.active),
            Action::Fullscreen => self.set_fullscreen(!self.fullscreen, false),
            Action::Back => {
                if let Some(view) = self.view() {
                    let _ = view.go_back();
                }
            }
            Action::Forward => {
                if let Some(view) = self.view() {
                    let _ = view.go_forward();
                }
            }
            Action::Reload => {
                if let Some(view) = self.view() {
                    let _ = view.reload();
                } else {
                    self.show();
                }
            }
            Action::Palette => self.say("crystal.palette()".into()),
            Action::Focus => {
                self.focus = !self.focus;
                if self.focus {
                    self.toast("Режим фокуса. Наведи мышь на верхний край, чтобы показать панель", "");
                }
                self.dirty = true;
            }
            Action::Notes => self.toggle_notes(),
            Action::Screenshot => self.screenshot(),
            Action::Incognito => self.incognito(None),
            Action::Print => {
                if let Some(view) = self.view() {
                    let _ = view.print();
                }
            }
            _ => self.native(action),
        }
    }

    #[cfg(windows)]
    fn native(&self, action: Action) {
        let Some(view) = self.view() else { return };
        match action {
            Action::HardReload => crate::win::hard_reload(view),
            Action::Find => crate::win::find(view),
            Action::DevTools => crate::win::devtools(view),
            Action::ZoomIn => crate::win::zoom(view, 1.1),
            Action::ZoomOut => crate::win::zoom(view, 1.0 / 1.1),
            Action::ZoomReset => crate::win::zoom(view, 0.0),
            _ => {}
        }
    }

    #[cfg(not(windows))]
    fn native(&self, _action: Action) {}

    fn select(&mut self, id: u64) {
        if id != self.tabs.active && self.tabs.activate(id) {
            if self.element_fullscreen {
                self.set_fullscreen(false, false);
            }
            self.show();
        }
    }

    fn mute(&mut self, id: u64) {
        let Some(tab) = self.tabs.get(id) else { return };
        tab.muted = !tab.muted;
        #[cfg(windows)]
        {
            let muted = tab.muted;
            if let Some(view) = self.views.get(&id) {
                crate::win::mute(view, muted);
            }
        }
        self.dirty = true;
    }

    fn apply(&mut self, mut value: Settings) {
        let old = self.shared.settings.borrow().clone();
        value.sanitize(&old);
        self.commit(old, value);
    }

    fn commit(&mut self, old: Settings, value: Settings) {
        self.shared.settings.replace(value.clone());
        self.disk.save("settings.json", &value);
        if old.zoom != value.zoom {
            for view in self.views.values() {
                let _ = view.zoom(f64::from(value.zoom) / 100.0);
            }
        }
        if old.cookie_banners != value.cookie_banners {
            self.building = false;
            self.update_filters();
        }
        if let Ok(mut exposed) = self.exposed.lock() {
            exposed.css = value.css.clone();
            exposed.wallpaper = value.wallpaper_type.clone();
        }
        #[cfg(windows)]
        {
            use wry::WebViewExtWindows;
            if old.theme != value.theme {
                for view in self.ui.iter().chain(self.popup.as_ref().map(|p| &p.view)) {
                    let _ = view.set_theme(page::theme(&value.theme));
                }
            }
            let armor = self.shared.armor.get();
            let script = page::tube(&value, armor);
            if page::tube(&old, armor) != script {
                for view in self.views.values() {
                    crate::win::page_script(view, script);
                }
            }
            let site = page::site_theme(&value);
            if page::site_theme(&old) != site {
                for view in self.views.values() {
                    let _ = view.set_theme(page::theme(&site));
                }
            }
        }
        if old.theme != value.theme {
            self.window.set_theme(theme(&value.theme));
        }
        self.tell_wishes();
        self.dirty = true;
    }

    fn log(&self, text: &str) {
        let path = self.disk.dir.join("errors.log");
        if std::fs::metadata(&path).map_or(0, |m| m.len()) < 256_000 {
            use std::io::Write;
            if let Ok(mut file) = std::fs::OpenOptions::new().create(true).append(true).open(&path) {
                let _ = writeln!(file, "{} {}", crate::update::VERSION, text.chars().take(2000).collect::<String>());
            }
        }
    }

    fn renew_filters(&mut self) {
        if self.shared.armor.get() == Armor::On {
            self.refresh_armor();
        } else {
            self.update_filters();
        }
    }

    fn update_filters(&mut self) {
        if self.building {
            return;
        }
        self.building = true;
        self.filters_failed = false;
        self.dirty = true;
        let (dir, proxy) = (self.disk.dir.clone(), self.proxy.clone());
        let cookies = self.shared.settings.borrow().cookie_banners;
        std::thread::spawn(move || {
            let _ = proxy.send_event(Event::Filters(shield::build_in_child(&dir, cookies)));
        });
    }

    fn data(&self, kind: &str, text: &str) -> Value {
        let words = text.to_lowercase();
        let fits = |url: &str, title: &str| {
            words.is_empty() || url.to_lowercase().contains(&words) || title.to_lowercase().contains(&words)
        };
        match kind {
            "history" => json!(
                self.library.history.iter().rev()
                    .filter(|v| fits(&v.url, &v.title)).take(300).collect::<Vec<_>>()
            ),
            "bookmarks" => json!(
                self.library.bookmarks.iter()
                    .filter(|b| fits(&b.url, &b.title)).collect::<Vec<_>>()
            ),
            _ => json!({
                "tiles": self.library.tiles(&self.shared.settings.borrow(), 7),
            }),
        }
    }

    fn command(&mut self, command: Command) {
        match command {
            Command::Ready => {
                let boot = json!({
                    "combos": keys::combos(),
                    "engines": ENGINES.map(|e| [e.0, e.1]),
                    "services": SERVICES.map(|s| [s.0, s.1]),
                    "version": env!("CARGO_PKG_VERSION"),
                });
                self.say(format!("crystal.boot({boot})"));
                self.dirty = true;
            }
            Command::Layout { page, ai } => {
                self.slot = page;
                self.ai_slot = ai;
                if let Some(view) = self.view() {
                    let _ = view.set_bounds(page.rect());
                }
                if let (Some(slot), Some(view)) = (ai, self.views.get(&AI)) {
                    let _ = view.set_bounds(slot.rect());
                }
                if !self.ready {
                    self.ready = true;
                    if self.shared.armor.get() == Armor::Arming {
                        self.arm();
                    }
                    self.show();
                    if self.tabs.current().url.is_empty() {
                        self.focus_address();
                    }
                }
            }
            Command::Go { text } => {
                let url = address::resolve(&text, &self.shared.settings.borrow());
                if !url.is_empty() {
                    self.load(self.tabs.active, &url);
                    if let Some(view) = self.view() {
                        let _ = view.focus();
                    }
                }
            }
            Command::Open { url, background } => self.open(&url, background),
            Command::NewTab => self.open("", false),
            Command::Close { id } => self.close(id),
            Command::CloseOthers { id } => {
                let others: Vec<u64> =
                    self.tabs.list.iter().map(|t| t.id).filter(|t| *t != id).collect();
                for other in others {
                    self.drop_view(other);
                    self.tabs.close(other);
                }
                self.show();
            }
            Command::Activate { id } => self.select(id),
            Command::Duplicate { id } => {
                if let Some(saved) = self.tabs.get(id).map(|t| t.saved()) {
                    self.tabs.open(saved, Some(id), true);
                    self.show();
                }
            }
            Command::Move { id, to } => {
                self.tabs.shift(id, to);
                self.dirty = true;
                self.unsaved = true;
            }
            Command::Awake { id } => {
                if let Some(tab) = self.tabs.get(id) {
                    tab.awake = !tab.awake;
                }
                self.dirty = true;
                self.unsaved = true;
            }
            Command::Mute { id } => self.mute(id),
            Command::Back => self.key(Action::Back),
            Command::Forward => self.key(Action::Forward),
            Command::Reload => self.key(Action::Reload),
            Command::Stop => {
                #[cfg(windows)]
                if let Some(view) = self.view() {
                    crate::win::stop(view);
                }
                let id = self.tabs.active;
                if let Some(tab) = self.tabs.get(id) {
                    tab.loading = false;
                }
                self.dirty = true;
            }
            Command::Key { code } => {
                let action = keys::command(code / 8, code & 1 != 0, code & 2 != 0, code & 4 != 0);
                if let Some(action) = action {
                    self.key(action);
                }
            }
            Command::Suggest { text } => {
                let found = json!(self.library.suggest(&text, 6));
                let target = address::resolve(&text, &self.shared.settings.borrow());
                let search = target == address::search_url(&text, &self.shared.settings.borrow());
                self.say(format!("crystal.suggest({},{found},{search})", json!(text)));
                self.ask_engine(&text);
            }
            Command::Data { kind, text } => {
                let data = self.data(&kind, &text);
                self.say(format!("crystal.data({},{data})", json!(kind)));
            }
            Command::Bookmark { url, title } => {
                self.library.toggle_bookmark(&url, &title);
                self.unsaved_library = true;
                self.dirty = true;
            }
            Command::Forget { url } => {
                self.library.history.retain(|v| v.url != url);
                self.unsaved_library = true;
            }
            Command::ForgetAll => {
                self.library.history.clear();
                self.unsaved_library = true;
            }
            Command::Ai => self.key(Action::Ai),
            Command::Ask { text } => self.ask(&text),
            Command::Shield => {
                let host = address::host(&self.tabs.current().url);
                if host.is_empty() {
                    return;
                }
                let mut settings = self.shared.settings.borrow().clone();
                if !settings.allowed.remove(&host) {
                    settings.allowed.insert(host);
                }
                self.apply(settings);
                self.reload_when_told();
            }
            Command::Filters => self.renew_filters(),
            Command::Settings { value } => self.apply(value),
            Command::Cancel { id } => {
                #[cfg(windows)]
                crate::win::cancel_download(id);
                #[cfg(not(windows))]
                let _ = id;
            }
            Command::Log { text } => {
                self.log(&text);
                eprintln!("ui: {text}");
            }
            Command::Update => self.restart(),
            Command::Incognito { url } => self.incognito(url.as_deref()),
            Command::Memory => {
                self.measure();
                self.dirty = true;
            }
            Command::Startup { on } => {
                #[cfg(windows)]
                {
                    crate::win::set_startup(on);
                    self.startup = Some(crate::win::startup_enabled());
                }
                let _ = on;
                self.dirty = true;
            }
            Command::CheckUpdates => self.check_updates(true),
            Command::DefaultBrowser => {
                #[cfg(windows)]
                {
                    crate::win::register_browser();
                    crate::win::open_default_apps();
                }
            }
            Command::ConfirmDownload => {
                #[cfg(windows)]
                if let Some(view) = self.view().or_else(|| self.views.values().next()) {
                    crate::win::download_dialog(view);
                }
            }
            Command::OpenFile { id } => {
                if let Some(download) = self.downloads.iter().find(|d| d.id == id && d.state == "done") {
                    system::launch(download.path.as_ref());
                }
            }
            Command::Reveal { id } => {
                if let Some(download) = self.downloads.iter().find(|d| d.id == id) {
                    system::reveal(download.path.as_ref());
                }
            }
            Command::Popup { kind, rect, data, focus } => self.open_popup(&kind, rect, data, focus),
            Command::PopupReady => {
                if let Some(popup) = &mut self.popup {
                    popup.ready = true;
                    let _ = popup.view.evaluate_script(&popup.script);
                }
            }
            Command::PopupSize { h } => {
                let room = self.whole().h;
                if let Some(popup) = self.popup.as_mut().filter(|p| p.open) {
                    popup.rect.h = h.min(room - popup.rect.y - 8.0).max(1.0);
                    let _ = popup.view.set_bounds(popup.rect.rect());
                    #[cfg(windows)]
                    {
                        crate::win::round(&popup.view, 12);
                        crate::win::show_quietly(&popup.view);
                        crate::win::raise(&popup.view);
                    }
                    #[cfg(not(windows))]
                    let _ = popup.view.set_visible(true);
                    if std::mem::take(&mut popup.focus) {
                        let _ = popup.view.focus();
                    }
                }
            }
            Command::PopupClose => self.close_popup(),
            Command::Minimize => self.window.set_minimized(true),
            Command::Maximize => self.window.set_maximized(!self.window.is_maximized()),
            Command::Quit => self.quit = true,
            Command::Drag => {
                let _ = self.window.drag_window();
            }
            Command::Resize { edge } => {
                let direction = match edge.as_str() {
                    "n" => ResizeDirection::North,
                    "s" => ResizeDirection::South,
                    "w" => ResizeDirection::West,
                    "e" => ResizeDirection::East,
                    "nw" => ResizeDirection::NorthWest,
                    "ne" => ResizeDirection::NorthEast,
                    "sw" => ResizeDirection::SouthWest,
                    _ => ResizeDirection::SouthEast,
                };
                let _ = self.window.drag_resize_window(direction);
            }
            Command::Pin { id } => {
                self.tabs.pin(id);
                self.dirty = true;
                self.unsaved = true;
            }
            Command::Tile { text } => {
                let url = address::resolve(&text, &self.shared.settings.borrow());
                let host = address::host(&url);
                if host.is_empty() {
                    return;
                }
                let mut settings = self.shared.settings.borrow().clone();
                settings.hidden.remove(&host);
                settings.tiles.retain(|t| address::host(&t.url) != host);
                settings.tiles.push(Bookmark { url, title: host });
                self.apply(settings);
            }
            Command::Untile { url } => {
                let host = address::host(&url);
                let mut settings = self.shared.settings.borrow().clone();
                settings.tiles.retain(|t| address::host(&t.url) != host);
                settings.hidden.insert(host);
                self.apply(settings);
            }
            Command::Model { id } => {
                let mut settings = self.shared.settings.borrow().clone();
                settings.ai = id;
                self.apply(settings);
                self.ask("");
            }
            Command::ExtensionAdd { link } => {
                self.extension_note = "Скачивается".into();
                self.dirty = true;
                let (dir, proxy) = (self.disk.dir.clone(), self.proxy.clone());
                let version = wry::webview_version().unwrap_or_else(|_| "140.0.0.0".into());
                std::thread::spawn(move || {
                    let found = extensions::download(&link, &dir, &version);
                    let _ = proxy.send_event(Event::Extension(found));
                });
            }
            Command::ExtensionFolder => {
                #[cfg(windows)]
                {
                    let proxy = self.proxy.clone();
                    std::thread::spawn(move || {
                        if let Some(folder) = crate::win::pick_folder() {
                            let _ = proxy.send_event(Event::Extension(Ok(folder)));
                        }
                    });
                }
            }
            Command::ExtensionSwitch { id, on } => self.switch_extension(&id, Some(on)),
            Command::ExtensionRemove { id } => {
                self.switch_extension(&id, None);
                if let Some(known) = self.registry.remove(&id) {
                    if known.folder.starts_with(self.disk.dir.join("extensions")) {
                        let _ = std::fs::remove_dir_all(known.folder);
                    }
                    self.disk.save("extensions.json", &self.registry);
                }
            }
            Command::ExtensionOpen { id } => {
                let page = self.registry.get(&id).map(|k| k.page.clone()).unwrap_or_default();
                if !page.is_empty() {
                    self.open(&format!("chrome-extension://{id}/{page}"), false);
                }
            }
            Command::ShieldOptions => self.open(&bundle::address("options.html"), false),
            Command::Sources => {
                let proxy = self.proxy.clone();
                std::thread::spawn(move || {
                    let _ = proxy.send_event(Event::Sources(import::detect()));
                });
            }
            Command::Import { id, name, bookmarks, history } => {
                if self.imports.get(&id).is_some_and(|s| s["state"] == "running") {
                    return;
                }
                self.imports.insert(id.clone(), json!({ "state": "running", "text": "" }));
                self.dirty = true;
                let proxy = self.proxy.clone();
                std::thread::spawn(move || {
                    let data = import::run(&id, bookmarks, history);
                    let _ = proxy.send_event(Event::Imported { id, name, data });
                });
            }
            Command::Wallpaper { data } => match crate::store::wallpaper(&data) {
                Ok((kind, bytes)) => {
                    if crate::store::replace(&self.disk.dir.join("wallpaper"), &bytes).is_ok() {
                        let old = self.shared.settings.borrow().clone();
                        let mut value = old.clone();
                        value.wallpaper_type = kind.into();
                        value.wallpaper_rev += 1;
                        value.backdrop = "image".into();
                        self.notice = String::new();
                        self.commit(old, value);
                    }
                }
                Err(text) => {
                    self.notice = text.into();
                    self.dirty = true;
                }
            },
            Command::WallpaperRemove => {
                let _ = std::fs::remove_file(self.disk.dir.join("wallpaper"));
                let old = self.shared.settings.borrow().clone();
                let mut value = old.clone();
                value.wallpaper_type.clear();
                if value.backdrop == "image" {
                    value.backdrop = "theme".into();
                }
                self.notice.clear();
                self.commit(old, value);
            }
            Command::ResetLook => {
                let old = self.shared.settings.borrow().clone();
                let mut value = old.clone();
                value.reset_look();
                let _ = std::fs::remove_file(self.disk.dir.join("wallpaper"));
                self.commit(old, value);
            }
            Command::Palette { text } => {
                let found = self.palette(&text);
                self.tell_popup(format!("popup.found({found})"));
            }
            Command::Run { id, arg } => match id.as_str() {
                "tab" => {
                    if let Ok(tab) = arg.parse() {
                        self.select(tab);
                    }
                }
                "go" => {
                    if self.tabs.current().url.is_empty() || address::is_internal(&self.tabs.current().url) {
                        let url = address::resolve(&arg, &self.shared.settings.borrow());
                        self.load(self.tabs.active, &url);
                    } else {
                        let url = address::resolve(&arg, &self.shared.settings.borrow());
                        self.open(&url, false);
                    }
                }
                "saveSet" => {
                    let tabs = self.tabs.list.iter().map(|t| t.saved()).collect();
                    match crate::store::save_set(&mut self.sets, &arg, tabs) {
                        Some(count) => {
                            self.disk.save("sets.json", &self.sets);
                            self.toast(format!("Набор «{}» сохранён: вкладок {count}", arg.trim()), "");
                        }
                        None => self.toast("Нечего сохранить: открой сайты и назови набор", ""),
                    }
                }
                "openSet" => self.open_set(&arg),
                "deleteSet" => {
                    self.sets.retain(|s| s.name != arg);
                    self.disk.save("sets.json", &self.sets);
                    self.toast(format!("Набор «{arg}» удалён"), "");
                }
                "pin" => {
                    self.tabs.pin(self.tabs.active);
                    self.unsaved = true;
                    self.dirty = true;
                }
                "theme" => {
                    let mut value = self.shared.settings.borrow().clone();
                    value.theme = if value.theme == "dark" { "light".into() } else { "dark".into() };
                    self.apply(value);
                }
                "allow" => self.command(Command::Shield),
                "vpn" => self.command(Command::VpnToggle),
                "filters" => self.renew_filters(),
                name => {
                    let action = match name {
                        "newTab" => Some(Action::NewTab),
                        "closeTab" => Some(Action::CloseTab),
                        "reopen" => Some(Action::Reopen),
                        "settings" => Some(Action::Settings),
                        "history" => Some(Action::History),
                        "bookmarks" => Some(Action::Bookmarks),
                        "downloads" => Some(Action::Downloads),
                        "bookmark" => Some(Action::Bookmark),
                        "ai" => Some(Action::Ai),
                        "notes" => Some(Action::Notes),
                        "focus" => Some(Action::Focus),
                        "screenshot" => Some(Action::Screenshot),
                        "incognito" => Some(Action::Incognito),
                        "mute" => Some(Action::Mute),
                        "fullscreen" => Some(Action::Fullscreen),
                        "print" => Some(Action::Print),
                        "devtools" => Some(Action::DevTools),
                        "hardReload" => Some(Action::HardReload),
                        _ => None,
                    };
                    if let Some(action) = action {
                        self.key(action);
                    }
                }
            },
            Command::NotesGet => {
                let host = address::host(&self.tabs.current().url);
                let site = self.notes.get(&host).filter(|_| !host.is_empty()).cloned().unwrap_or_default();
                let general = self.notes.get("").cloned().unwrap_or_default();
                self.say(format!("crystal.notes({})", json!({ "host": host, "site": site, "general": general })));
            }
            Command::NotesSet { key, text } => {
                let text: String = text.chars().take(50_000).collect();
                if text.trim().is_empty() {
                    self.notes.remove(&key);
                } else {
                    self.notes.insert(key, text);
                }
                self.disk.save("notes.json", &self.notes);
            }
            Command::VpnToggle => {
                if self.vpn.shared.is_some() {
                    self.toast("В инкогнито VPN идёт через основное окно. Выключить его можно там", "");
                    return;
                }
                if self.vpn.stored.profile.is_none() {
                    return self.command(Command::OpenVpn);
                }
                self.vpn.stored.on = !self.vpn.stored.on;
                self.disk.save("vpn.json", &self.vpn.stored);
                if self.vpn.stored.on {
                    self.vpn_start();
                } else {
                    self.vpn_stop();
                }
            }
            Command::VpnWarp => {
                if self.vpn.busy {
                    return;
                }
                self.vpn.busy = true;
                self.vpn.error.clear();
                self.dirty = true;
                let proxy = self.proxy.clone();
                std::thread::spawn(move || {
                    let request = vpn::warp_request();
                    let headers = format!("Content-Type: application/json; charset=UTF-8\r\nAccept: application/json\r\nCF-Client-Version: {}\r\n", vpn::WARP_CLIENT);
                    let result = match system::post_json(vpn::WARP_HOST, vpn::WARP_PATH, vpn::WARP_AGENT, &headers, &request.body) {
                        Ok((200, body)) => vpn::warp_profile(request.private, &body),
                        Ok((status, body)) => Err(vpn::explain(status, &body)),
                        Err(text) => Err(vpn::explain(0, &text)),
                    };
                    let _ = proxy.send_event(Event::VpnProfile(result));
                });
            }
            Command::VpnImport { text } => {
                let _ = self.proxy.send_event(Event::VpnProfile(vpn::parse_conf(&text)));
            }
            Command::VpnRemove => {
                self.vpn_stop();
                self.vpn.stored = vpn::Stored::default();
                self.disk.save("vpn.json", &self.vpn.stored);
                self.vpn.restart = false;
            }
            Command::Restart => self.restart(),
            Command::OpenVpn => {
                self.section = Some("vpn");
                self.page("settings");
                self.dirty = true;
            }
            Command::RevealShot => {
                if let Some(path) = &self.last_shot {
                    system::reveal(path);
                }
            }
            Command::ForgetBookmarks => {
                self.library.bookmarks.clear();
                self.unsaved_library = true;
                self.save();
                self.dirty = true;
            }
            Command::ClearSiteData => {
                if let Some(ui) = &self.ui {
                    let _ = ui.clear_all_browsing_data();
                }
            }
            Command::FinishWelcome => {
                let mut settings = self.shared.settings.borrow().clone();
                settings.onboarded = true;
                self.apply(settings);
                self.load(self.tabs.active, "");
                self.focus_address();
            }
            Command::FocusPage => {
                if let Some(view) = self.view() {
                    let _ = view.focus();
                }
            }
        }
    }

    fn note(&mut self, id: u64, note: Note) {
        match note {
            Note::Open { url, background } => {
                if !self.ask_about(id, &url, background) {
                    self.open(&url, background);
                }
                return;
            }
            Note::Verdict { popup, ad } => return self.verdict(popup, ad),
            Note::Leave => return self.load(id, ""),
            Note::Download(download) => {
                let ended = download.state != "active";
                let tab = download.tab;
                match self.downloads.iter_mut().find(|d| d.id == download.id) {
                    Some(known) => {
                        let native = known.native;
                        *known = download;
                        known.native |= native;
                    }
                    None => self.downloads.push(download),
                }
                if ended && !self.downloading(tab) {
                    self.lingering.retain(|l| l.0 != tab);
                }
                self.dirty = true;
                return;
            }
            Note::Closed if id == AI => return self.set_ai(false),
            Note::Closed => return self.close(id),
            Note::Crashed => {
                if id == AI {
                    self.set_ai(false);
                } else {
                    self.drop_view(id);
                    if let Some(tab) = self.tabs.get(id) {
                        tab.title = "Вкладка упала, нажми обновить".into();
                    }
                }
                return;
            }
            Note::Fullscreen(on) => {
                if id == self.tabs.active {
                    self.set_fullscreen(on, true);
                }
                return;
            }
            _ => {}
        }
        if !self.views.contains_key(&id) {
            return;
        }
        let active = id == self.tabs.active;
        let Some(tab) = self.tabs.get(id) else {
            return;
        };
        self.dirty = true;
        match note {
            Note::Title(title) => {
                tab.title = title.clone();
                let url = tab.url.clone();
                self.library.retitle(&url, &title);
                if active {
                    self.window.set_title(&format!("{title} - Crystal"));
                }
            }
            Note::Address { url, back, forward } => {
                tab.back = back;
                tab.forward = forward;
                if address::host(&tab.url) != address::host(&url) {
                    tab.icon.clear();
                }
                if tab.url != url {
                    tab.url = url;
                    self.unsaved = true;
                }
            }
            Note::Loading(true) => {
                tab.loading = true;
                tab.blocked = 0;
                if let Some(view) = self.views.get(&id) {
                    let url = view.url().unwrap_or_else(|_| tab.url.clone());
                    page::decorate(view, &self.shared, &url);
                }
            }
            Note::Loading(false) => {
                tab.loading = false;
                #[cfg(not(windows))]
                if let Some(url) = self.views.get(&id).and_then(|v| v.url().ok()) {
                    tab.url = url;
                }
                let scroll = std::mem::take(&mut tab.scroll);
                let (url, title) = (tab.url.clone(), tab.title.clone());
                if scroll.1 > 0.0 {
                    if let Some(view) = self.views.get(&id) {
                        let _ = view.evaluate_script(&format!("scrollTo({},{})", scroll.0, scroll.1));
                    }
                }
                if !self.private {
                    self.library.visit(&url, &title, now());
                }
                self.unsaved_library = true;
                self.unsaved = true;
            }
            Note::Icon(icon) => {
                let safe = address::is_web(&icon) || icon.starts_with("data:image/");
                let url = tab.url.clone();
                tab.icon = if safe { icon } else { String::new() };
                let icon = tab.icon.clone();
                self.library.remember_icon(&url, &icon);
                self.unsaved_library = true;
            }
            Note::Audio { playing, muted } => {
                tab.playing = playing;
                tab.muted = muted;
                tab.seen = Instant::now();
            }
            Note::Blocked => tab.blocked += 1,
            Note::Count(count) => tab.blocked = count,
            Note::Rest(answer) => {
                let state: Vec<f64> = serde_json::from_str(&answer).unwrap_or_default();
                let quiet = !active && !tab.playing && !tab.awake;
                if let ([x, y, typed], true) = (state.as_slice(), quiet) {
                    if *typed == 0.0 {
                        tab.scroll = (*x, *y);
                        self.unsaved = true;
                        if !self.downloading(id) {
                            self.drop_view(id);
                        }
                    } else {
                        tab.seen = Instant::now();
                    }
                }
            }
            _ => {}
        }
    }

    fn watch_downloads(&mut self) {
        let mut prompt = false;
        let active: Vec<(u64, i64, String)> = self.downloads.iter().filter(|d| d.state == "active" && !d.native).map(|d| (d.id, d.received, d.name.to_lowercase())).collect();
        self.stalls.retain(|id, _| active.iter().any(|a| a.0 == *id));
        for (id, received, name) in active {
            let entry = self.stalls.entry(id).or_insert((Instant::now(), received, false));
            if entry.1 != received {
                *entry = (Instant::now(), received, false);
                self.dirty = true;
                continue;
            }
            let _ = name;
            if !entry.2 && entry.0.elapsed() > Duration::from_millis(2500) && received == 0 {
                entry.2 = true;
                prompt = true;
                self.dirty = true;
            }
        }
        if prompt {
            #[cfg(windows)]
            if let Some(view) = self.view().or_else(|| self.views.values().next()) {
                crate::win::download_dialog(view);
            }
        }
    }

    fn downloading_now(&self) -> bool {
        self.downloads.iter().any(|d| d.state == "active" && !d.native)
    }

    fn tick(&mut self) {
        self.folding();
        self.rest_courier();
        if self.tabs.current().url.starts_with("crystal:settings") {
            self.measure();
            self.dirty = true;
        }
        #[cfg(windows)]
        if !self.private && (self.startup.is_none() || self.startup_seen.elapsed() > Duration::from_secs(3)) {
            self.startup_seen = Instant::now();
            let now = Some(crate::win::startup_enabled());
            if now != self.startup {
                self.startup = now;
                self.dirty = true;
            }
        }
        let stale = self.vpn.tried.is_none_or(|t| t.elapsed() > Duration::from_secs(15));
        if self.vpn.stored.on && self.vpn.tunnel.is_none() && self.vpn.relay.is_some() && stale {
            self.vpn_start();
        }
        if self.vpn.tunnel.is_some() {
            self.dirty = true;
        }
        let minutes = self.shared.settings.borrow().sleep;
        let idle = if system::low_memory() {
            Duration::from_secs(60)
        } else {
            Duration::from_secs(minutes * 60)
        };
        if minutes > 0 {
            for id in self.tabs.sleepers(idle, Instant::now()) {
                if self.downloading(id) {
                    continue;
                }
                if let Some(view) = self.views.get(&id) {
                    let proxy = self.proxy.clone();
                    let _ = view.evaluate_script_with_callback(REST, move |answer| {
                        let _ = proxy.send_event(Event::Page(id, Note::Rest(answer)));
                    });
                }
            }
        }
        let due = match self.updates.checked {
            Some(at) => at.elapsed() > Duration::from_secs(3600),
            None => self.born.elapsed() > Duration::from_secs(8),
        };
        if due && !self.private && self.updates.ready.is_none() && self.shared.settings.borrow().updates {
            self.check_updates(false);
        }
        self.save();
    }

    fn save(&mut self) {
        if std::mem::take(&mut self.unsaved) {
            let tabs: Vec<Saved> =
                self.tabs.list.iter().filter(|t| !t.url.is_empty()).map(|t| t.saved()).collect();
            let active = self
                .tabs
                .list
                .iter()
                .filter(|t| !t.url.is_empty())
                .position(|t| t.id == self.tabs.active)
                .unwrap_or(0);
            self.disk.save("session.json", &Session { tabs, active });
        }
        if std::mem::take(&mut self.unsaved_library) {
            self.disk.save("history.json", &self.library.history);
            self.disk.save("bookmarks.json", &self.library.bookmarks);
            self.disk.save("icons.json", &self.library.icons);
        }
    }

    fn flush(&mut self) {
        if !self.dirty || self.ui.is_none() {
            return;
        }
        let gap = Duration::from_millis(33);
        if self.last_flush.elapsed() < gap {
            self.wake = Some(self.last_flush + gap);
            return;
        }
        self.dirty = false;
        self.wake = None;
        self.last_flush = Instant::now();
        let tab = self.tabs.current();
        let host = address::host(&tab.url);
        let settings = self.shared.settings.borrow();
        let state = json!({
            "tabs": self.tabs.list,
            "active": self.tabs.active,
            "host": host,
            "guarded": Shield::guards(&settings, &tab.url),
            "bookmarked": self.library.bookmarked(&tab.url),
            "bar": self.library.bookmarks.iter().rev().take(60).collect::<Vec<_>>(),
            "ai": self.ai,
            "downloads": self.downloads.iter().map(|d| {
                let mut value = json!(d);
                value["waiting"] = json!(self.stalls.get(&d.id).is_some_and(|s| s.2));
                value
            }).collect::<Vec<_>>(),
            "settings": *settings,
            "fullscreen": self.fullscreen,
            "private": self.private,
            "maximized": self.window.is_maximized(),
            "extensions": self.extensions,
            "extensionNote": self.extension_note,
            "windows": cfg!(windows),
            "welcome": !settings.onboarded,
            "imports": self.imports,
            "notice": self.notice,
            "vpn": self.vpn_state(),
            "update": {
                "ready": self.updates.ready.as_ref().map(|r| r.0.version.clone()),
                "busy": self.updates.busy,
                "error": self.updates.error,
            },
            "section": self.section,
            "focus": self.focus,
            "notes": self.notes_open,
            "toast": self.toast,
            "sets": self.sets.iter().map(|s| json!({ "name": s.name, "count": s.tabs.len() })).collect::<Vec<_>>(),
            "fonts": crate::store::FONTS,
            "filters": if self.building { "building" }
                else if self.filters_failed { "failed" }
                else if self.shared.shield.borrow().ready() { "ready" }
                else { "none" },
            "rules": self.shared.shield.borrow().rules(),
            "armor": (self.shared.armor.get() != Armor::Plain).then_some(self.guard.rules),
            "startup": self.startup,
            "memory": self.memory.map(|(bytes, count)| json!({ "mb": bytes / 1_048_576, "processes": count })),
        });
        self.section = None;
        self.say(format!("crystal.state({state})"));
    }

    fn resize(&mut self) {
        self.folding();
        self.close_popup();
        self.dirty = true;
        if let Some(ui) = &self.ui {
            let _ = ui.set_bounds(self.whole().rect());
        }
    }

    fn wake(&mut self) {
        let path = self.disk.dir.join("open.txt");
        if let Ok(url) = std::fs::read_to_string(&path) {
            let _ = std::fs::remove_file(path);
            self.open_outside(url.trim());
        }
        self.window.set_minimized(false);
        self.window.set_focus();
    }

    fn open_outside(&mut self, text: &str) {
        if address::is_web(text) || text.to_lowercase().starts_with("file:///") {
            if self.tabs.current().url.is_empty() {
                self.load(self.tabs.active, text);
            } else {
                self.open(text, false);
            }
        } else if std::path::Path::new(text).is_file() {
            if let Some(url) = std::path::absolute(text).ok().and_then(|p| url::Url::from_file_path(p).ok()) {
                self.open_outside(url.as_str());
            }
        }
    }

    fn handle(&mut self, event: Event) {
        match event {
            Event::Ui(text) => match serde_json::from_str(&text) {
                Ok(command) => self.command(command),
                Err(error) => eprintln!("{error}: {text}"),
            },
            Event::Page(id, note) => self.note(id, note),
            Event::Key(action) => self.key(action),
            Event::Filters(built) => {
                self.building = false;
                let plain = self.shared.armor.get() == Armor::Plain;
                self.filters_failed = plain && !(built && self.shared.shield.borrow_mut().load(&self.disk.dir));
                self.dirty = true;
            }
            Event::Wake => self.wake(),
            Event::Extension(found) => self.extension(found),
            Event::Installed(Ok((id, known))) => {
                self.registry.insert(id, known);
                self.disk.save("extensions.json", &self.registry);
                self.extension_note.clear();
                self.dirty = true;
                self.refresh_extensions();
            }
            Event::Installed(Err(text)) => {
                self.extension_note = format!("Расширение не установилось: {text}");
                self.dirty = true;
            }
            Event::ExtensionsChanged => self.refresh_extensions(),
            Event::Armed(result) => self.armed(result),
            Event::Courier(text) => self.courier_said(&text),
            Event::Vpn => self.dirty = true,
            Event::VpnProfile(result) => {
                self.vpn.busy = false;
                match result {
                    Ok(profile) => self.vpn_use(profile),
                    Err(text) => {
                        self.vpn.error = text;
                        self.dirty = true;
                    }
                }
            }
            Event::Shot(Ok(path)) => {
                self.last_shot = Some(path);
                self.toast("Снимок сохранён в «Изображения\\Crystal»", "revealShot");
            }
            Event::Shot(Err(text)) => self.toast(text, ""),
            Event::Update(result) => self.updated(result),
            Event::Suggested { text, list } => self.say(format!("crystal.remote({},{})", json!(text), json!(list))),
            Event::Sources(list) => self.say(format!("crystal.sources({})", json!(list))),
            Event::Imported { id, name, data } => {
                let empty = data.bookmarks.is_empty() && data.history.is_empty();
                let failed = data.failed;
                let (marks, visits) = self.library.merge(data.bookmarks, data.history);
                self.unsaved_library = true;
                self.save();
                let status = if empty && failed {
                    json!({ "state": "failed", "text": format!("Не получилось прочитать данные {name}. Закрой {name} и нажми «Повторить».") })
                } else if marks + visits == 0 {
                    json!({ "state": "done", "text": "Всё это уже есть в Crystal" })
                } else {
                    json!({ "state": "done", "text": format!("Перенесено: закладок {marks}, записей истории {visits}") })
                };
                self.imports.insert(id, status);
                self.dirty = true;
            }
            Event::Extensions(list) => {
                self.drop_twins(&list);
                self.extensions = list
                    .into_iter()
                    .filter(|e| !e.1.starts_with("Microsoft ") && e.0 != bundle::ID)
                    .map(|(id, name, enabled)| Extension {
                        page: self.registry.get(&id).map(|k| k.page.clone()).unwrap_or_default(),
                        id,
                        name,
                        enabled,
                    })
                    .collect();
                self.dirty = true;
            }
        }
    }
}

fn theme(name: &str) -> Option<tao::window::Theme> {
    match name {
        "dark" => Some(tao::window::Theme::Dark),
        "light" => Some(tao::window::Theme::Light),
        _ => None,
    }
}

#[cfg(windows)]
fn lighten(view: &WebView, low: bool) {
    use wry::WebViewExtWindows;
    let level = if low { wry::MemoryUsageLevel::Low } else { wry::MemoryUsageLevel::Normal };
    let _ = view.set_memory_usage_level(level);
}

#[cfg(not(windows))]
fn lighten(_view: &WebView, _low: bool) {}

pub fn run(url: Option<String>, restarted: bool, boot: bool, private: bool) {
    let dir = system::data_dir();
    let _ = std::fs::create_dir_all(&dir);
    let event_loop = EventLoopBuilder::<Event>::with_user_event().build();
    let proxy = event_loop.create_proxy();
    let wake = proxy.clone();
    if !private && !system::single(&dir, url.as_deref(), move || {
        let _ = wake.send_event(Event::Wake);
    }) {
        return;
    }
    let profile = if private { system::private_dir(&dir) } else { dir.join("profile") };
    if !private {
        let _ = system::private_dir(&dir);
    }
    let disk = Disk { dir: dir.clone(), readonly: private };
    let settings: Settings = disk.load("settings.json");
    let library = Library {
        history: disk.load("history.json"),
        bookmarks: disk.load("bookmarks.json"),
        icons: disk.load("icons.json"),
    };
    let mut tabs = Tabs::new();
    if private {
        let first = url.as_deref().filter(|u| address::is_web(u)).unwrap_or_default();
        tabs.open(Saved { url: first.into(), ..Default::default() }, None, true);
    } else if settings.restore {
        let session: Session = disk.load("session.json");
        let active = session.active;
        for saved in session.tabs {
            tabs.open(saved, None, false);
        }
        if let Some(tab) = tabs.list.get(active) {
            let id = tab.id;
            tabs.activate(id);
        }
    }
    if tabs.list.is_empty() {
        let url = if settings.onboarded { "" } else { "crystal:welcome" };
        tabs.open(Saved { url: url.into(), ..Default::default() }, None, true);
    }
    let builder = WindowBuilder::new();
    #[cfg(windows)]
    let builder = {
        use tao::platform::windows::WindowBuilderExtWindows;
        builder.with_undecorated_shadow(true)
    };
    let window = match builder
        .with_decorations(false)
        .with_title(if private { "Crystal Инкогнито" } else { "Crystal" })
        .with_inner_size(LogicalSize::new(1280.0, 820.0))
        .with_min_inner_size(LogicalSize::new(720.0, 440.0))
        .with_theme(theme(if private { "dark" } else { &settings.theme }))
        .with_maximized(cfg!(windows))
        .with_window_icon(icon())
        .build(&event_loop)
    {
        Ok(window) => window,
        Err(error) => return eprintln!("{error}"),
    };
    if boot {
        window.set_minimized(true);
    }
    #[cfg(target_os = "linux")]
    let fixed = {
        use gtk::prelude::*;
        use tao::platform::unix::WindowExtUnix;
        let fixed = gtk::Fixed::new();
        fixed.show_all();
        if let Some(root) = window.default_vbox() {
            root.pack_start(&fixed, true, true, 0);
        }
        fixed
    };
    let folder = if private || !cfg!(windows) { None } else { bundle::unpack(&dir) };
    let pact = if private { Default::default() } else { bundle::Pact::load(&disk) };
    let armor = match &folder {
        None => Armor::Plain,
        Some(_) if pact.settled() => Armor::On,
        Some(_) => Armor::Arming,
    };
    let mut shield = Shield::default();
    if armor == Armor::Plain {
        shield.load(&dir);
    }
    let registry: Registry = disk.load("extensions.json");
    let stored: vpn::Stored = disk.load("vpn.json");
    let shared = if private && stored.on && system::main_running() {
        std::fs::read_to_string(dir.join("relay.port")).ok().and_then(|t| t.trim().parse::<u16>().ok())
    } else {
        None
    };
    let relay = if stored.profile.is_some() && shared.is_none() { socks::listen(socks::Route::default()).ok() } else { None };
    if let (false, Some(relay)) = (private, &relay) {
        let _ = std::fs::write(dir.join("relay.port"), relay.port.to_string());
    }
    let link = bundle::link(&pact.key);
    let mut app = App {
        guard: armor::Guard::new(folder, pact),
        vpn: Vpn { stored, relay, shared, ..Default::default() },
        private,
        updates: Updates::default(),
        born: Instant::now(),
        startup: None,
        startup_seen: Instant::now(),
        memory: None,
        deferred: boot,
        folded: false,
        section: restarted.then_some("vpn"),
        popup: None,
        quit: false,
        registry,
        extensions: Vec::new(),
        extension_note: String::new(),
        imports: Default::default(),
        exposed: Default::default(),
        notice: String::new(),
        notes: disk.load("notes.json"),
        sets: disk.load("sets.json"),
        focus: false,
        notes_open: false,
        toast: Value::Null,
        toast_id: 0,
        suggester: None,
        last_shot: None,
        window,
        context: WebContext::new(Some(profile)),
        proxy,
        shared: Rc::new(Shared {
            armor: Cell::new(armor),
            link,
            shield: RefCell::new(shield),
            settings: RefCell::new(settings),
            downloads: Cell::new(0),
        }),
        disk,
        library,
        tabs,
        ui: None,
        views: HashMap::new(),
        lingering: Vec::new(),
        downloads: Vec::new(),
        stalls: HashMap::new(),
        last_flush: Instant::now(),
        wake: None,
        pulse: Instant::now(),
        slot: Slot { x: 0.0, y: 0.0, w: 1.0, h: 1.0 },
        ai_slot: None,
        ai: false,
        ready: false,
        fullscreen: false,
        element_fullscreen: false,
        building: false,
        filters_failed: false,
        dirty: false,
        unsaved: false,
        unsaved_library: false,
        #[cfg(target_os = "linux")]
        fixed,
    };
    if app.vpn.stored.on && app.vpn.shared.is_none() {
        app.vpn_start();
    }
    if let Ok(mut exposed) = app.exposed.lock() {
        let settings = app.shared.settings.borrow();
        exposed.css = settings.css.clone();
        exposed.wallpaper = settings.wallpaper_type.clone();
    }
    if let Err(error) = app.create_ui() {
        fail(&format!("Не удалось запустить WebView2: {error}"));
        return;
    }
    app.refresh_extensions();
    if armor == Armor::On {
        app.arm();
    }
    #[cfg(windows)]
    std::thread::spawn(crate::win::ensure_registered);
    if shield::stale(&dir) {
        app.update_filters();
    }
    if let Some(url) = url.filter(|_| !private) {
        app.open_outside(&url);
    }
    let mut next = Instant::now() + TICK;
    event_loop.run(move |event, _, flow| {
        match event {
            TaoEvent::UserEvent(event) => app.handle(event),
            TaoEvent::WindowEvent { event, .. } => match event {
                WindowEvent::CloseRequested => app.quit = true,
                WindowEvent::Resized(_) | WindowEvent::ScaleFactorChanged { .. } => app.resize(),
                WindowEvent::Focused(true) => app.folding(),
                _ => {}
            },
            TaoEvent::MainEventsCleared => app.flush(),
            _ => {}
        }
        if app.quit {
            app.unsaved = true;
            app.save();
            app.apply_update(false);
            app.popup = None;
            app.dismiss_courier();
            app.views.clear();
            app.lingering.clear();
            app.ui = None;
            *flow = ControlFlow::Exit;
            return;
        }
        if Instant::now() >= next {
            next = Instant::now() + TICK;
            app.tick();
        }
        app.keep_time();
        let mut until = next;
        if let Some(at) = app.deadline() {
            until = until.min(at);
        }
        if app.downloading_now() {
            if app.pulse.elapsed() >= Duration::from_secs(1) {
                app.pulse = Instant::now();
                app.watch_downloads();
            }
            until = until.min(app.pulse + Duration::from_secs(1));
        }
        if app.dirty {
            if let Some(wake) = app.wake {
                until = until.min(wake);
            }
        }
        *flow = ControlFlow::WaitUntil(until);
    });
}

#[cfg(windows)]
fn icon() -> Option<tao::window::Icon> {
    use tao::platform::windows::IconExtWindows;
    tao::window::Icon::from_resource(1, None).ok()
}

#[cfg(not(windows))]
fn icon() -> Option<tao::window::Icon> {
    None
}

#[cfg(windows)]
fn fail(text: &str) {
    use windows::Win32::UI::WindowsAndMessaging::{MB_ICONERROR, MessageBoxW};
    use windows::core::{HSTRING, w};
    unsafe {
        MessageBoxW(None, &HSTRING::from(text), w!("Crystal"), MB_ICONERROR);
    }
}

#[cfg(not(windows))]
fn fail(text: &str) {
    eprintln!("{text}");
}
