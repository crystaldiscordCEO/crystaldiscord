use crate::address;
use crate::app::{Event, Proxy};
use crate::shield::Shield;
use crate::store::Settings;
use std::cell::{Cell, RefCell};
use std::rc::Rc;
use tao::window::Window;
use wry::{NewWindowResponse, PageLoadEvent, Rect, WebContext, WebView, WebViewBuilder};

#[derive(Debug)]
pub enum Note {
    Title(String),
    Address { url: String, back: bool, forward: bool },
    Loading(bool),
    Icon(String),
    Audio { playing: bool, muted: bool },
    Open { url: String, background: bool },
    Blocked,
    Count(u32),
    Verdict { popup: u64, ad: bool },
    Leave,
    Fullscreen(bool),
    Crashed,
    Closed,
    Rest(String),
    Download(Download),
}

#[derive(Debug, Clone, serde::Serialize)]
pub struct Download {
    pub id: u64,
    #[serde(skip)]
    pub tab: u64,
    pub path: String,
    pub name: String,
    pub received: i64,
    pub total: i64,
    pub state: &'static str,
    pub native: bool,
}

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Armor {
    Plain,
    Arming,
    On,
}

pub struct Shared {
    pub armor: Cell<Armor>,
    pub link: String,
    pub shield: RefCell<Shield>,
    pub settings: RefCell<Settings>,
    pub downloads: Cell<u64>,
}

pub struct Host<'a> {
    pub window: &'a Window,
    pub context: &'a mut WebContext,
    pub proxy: &'a Proxy,
    pub shared: &'a Rc<Shared>,
    #[cfg(windows)]
    pub environment: webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Environment,
    #[cfg(target_os = "linux")]
    pub fixed: &'a gtk::Fixed,
}

pub const TUBE: &str = concat!(include_str!("../assets/youtube.js"), include_str!("../assets/youtube-look.js"));
pub const COSMETIC: &str = include_str!("../assets/cosmetic.js");

pub fn tube(settings: &Settings, armor: Armor) -> Option<&'static str> {
    (armor == Armor::Plain && settings.shield && !settings.allowed.contains("youtube.com")).then_some(TUBE)
}

pub fn args(force_dark: bool, no_autoplay: bool, lite: bool, proxy: Option<u16>) -> String {
    let mut args = String::from(
        "--process-per-site --disable-features=msWebOOUI,msPdfOOUI,SpareRendererForSitePerProcess,BackForwardCache,OptimizationHints,MediaRouter",
    );
    if force_dark {
        args.push_str(" --enable-features=WebContentsForceDark");
    }
    if lite {
        args.push_str(" --enable-low-end-device-mode --renderer-process-limit=4 --js-flags=--optimize-for-size");
    }
    if no_autoplay {
        args.push_str(" --autoplay-policy=user-gesture-required");
    }
    if cfg!(feature = "lab") {
        args.push(' ');
        args.push_str(&std::env::var("CRYSTAL_LAB").unwrap_or_default());
    }
    if let Some(port) = proxy {
        args.push_str(&format!(" --proxy-server=socks5://127.0.0.1:{port} --force-webrtc-ip-handling-policy=disable_non_proxied_udp"));
    }
    args
}

pub fn site_theme(settings: &Settings) -> String {
    match settings.sites_theme.as_str() {
        "dark" | "light" => settings.sites_theme.clone(),
        _ => settings.theme.clone(),
    }
}

pub fn place<'a>(
    builder: WebViewBuilder<'a>,
    window: &'a Window,
    #[cfg(target_os = "linux")] fixed: &gtk::Fixed,
) -> wry::Result<WebView> {
    #[cfg(target_os = "linux")]
    {
        use wry::WebViewBuilderExtUnix;
        let _ = window;
        builder.build_gtk(fixed)
    }
    #[cfg(windows)]
    builder.build_as_child(window)
}

fn hide_ads(view: &WebView, style: &str) {
    let css = serde_json::to_string(style).unwrap_or_default();
    let _ = view.evaluate_script(&format!(
        "(()=>{{const s=document.createElement('style');s.textContent={css};(document.head||document.documentElement).append(s)}})()"
    ));
}

pub fn decorate(view: &WebView, shared: &Shared, url: &str) {
    if cfg!(windows) || !Shield::guards(&shared.settings.borrow(), url) {
        return;
    }
    let style = shared.shield.borrow().style(url);
    if let Some(style) = style {
        hide_ads(view, &style);
    }
}

pub fn build(host: Host, id: u64, url: &str, bounds: Rect) -> wry::Result<WebView> {
    let send = {
        let proxy = host.proxy.clone();
        move |note| {
            let _ = proxy.send_event(Event::Page(id, note));
        }
    };
    let (title, load, open) = (send.clone(), send.clone(), send.clone());
    let builder = WebViewBuilder::new_with_web_context(host.context)
        .with_bounds(bounds)
        .with_devtools(true)
        .with_hotkeys_zoom(true)
        .with_focused(false)
        .with_document_title_changed_handler(move |text| title(Note::Title(text)))
        .with_on_page_load_handler(move |event, _| {
            load(Note::Loading(matches!(event, PageLoadEvent::Started)))
        })
        .with_new_window_req_handler(move |url, features| {
            if address::is_web(&url) {
                if features.size.is_some() || address::is_auth_popup(&url) {
                    NewWindowResponse::Allow
                } else {
                    open(Note::Open { url, background: crate::page::background_click() });
                    NewWindowResponse::Deny
                }
            } else if url.is_empty() || url == "about:blank" {
                NewWindowResponse::Allow
            } else {
                NewWindowResponse::Deny
            }
        });
    #[cfg(not(windows))]
    let builder = match tube(&host.shared.settings.borrow(), host.shared.armor.get()) {
        Some(script) => builder.with_initialization_script(script),
        None => builder,
    };
    #[cfg(windows)]
    let builder = {
        use wry::WebViewBuilderExtWindows;
        builder
            .with_environment(host.environment.clone())
            .with_theme(theme(&site_theme(&host.shared.settings.borrow())))
    };
    let view = place(
        builder,
        host.window,
        #[cfg(target_os = "linux")]
        host.fixed,
    )?;
    #[cfg(windows)]
    {
        if let Err(error) = crate::win::attach(&view, id, host.proxy, host.shared, url) {
            eprintln!("{error}");
        }
        crate::win::page_script(&view, tube(&host.shared.settings.borrow(), host.shared.armor.get()));
    }
    view.load_url(url)?;
    Ok(view)
}

#[cfg(windows)]
pub fn background_click() -> bool {
    crate::win::background_click()
}

#[cfg(not(windows))]
pub fn background_click() -> bool {
    false
}

#[cfg(windows)]
pub fn theme(name: &str) -> wry::Theme {
    match name {
        "dark" => wry::Theme::Dark,
        "light" => wry::Theme::Light,
        _ => wry::Theme::Auto,
    }
}
