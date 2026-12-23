use crate::address;
use crate::app::{Event, Proxy};
use crate::bundle::{self, Word};
use crate::keys;
use crate::page::{Armor, Download, Note, Shared};
use crate::shield::Shield;
use std::cell::RefCell;
use std::path::Path;
use std::rc::Rc;
use webview2_com::Microsoft::Web::WebView2::Win32::*;
use webview2_com::*;
use windows::Win32::Foundation::*;
use windows::Win32::System::Com::Urlmon::URLDownloadToFileW;
use windows::Win32::System::SystemInformation::{GetLocalTime, GlobalMemoryStatusEx, MEMORYSTATUSEX};
use windows::Win32::System::Threading::*;
use windows::Win32::UI::Input::KeyboardAndMouse::*;
use windows::Win32::System::Com::{
    CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED, CoCreateInstance, CoInitializeEx, CoTaskMemFree,
};
use windows::Win32::UI::Shell::{
    FOLDERID_Pictures, FOS_PICKFOLDERS, SHCreateMemStream, FileOpenDialog, IFileOpenDialog, KF_FLAG_DEFAULT, SHCreateStreamOnFileEx, SHGetKnownFolderPath,
    SIGDN_FILESYSPATH,
};
use windows::Win32::UI::WindowsAndMessaging::{
    ASFW_ANY, AllowSetForegroundWindow, HWND_TOP, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SetWindowPos,
};
use windows::core::{BOOL, HSTRING, Interface, PWSTR, Result, w};
use wry::{WebView, WebViewExtWindows};

const CHECKED: [COREWEBVIEW2_WEB_RESOURCE_CONTEXT; 8] = [
    COREWEBVIEW2_WEB_RESOURCE_CONTEXT_DOCUMENT,
    COREWEBVIEW2_WEB_RESOURCE_CONTEXT_SCRIPT,
    COREWEBVIEW2_WEB_RESOURCE_CONTEXT_IMAGE,
    COREWEBVIEW2_WEB_RESOURCE_CONTEXT_MEDIA,
    COREWEBVIEW2_WEB_RESOURCE_CONTEXT_XML_HTTP_REQUEST,
    COREWEBVIEW2_WEB_RESOURCE_CONTEXT_FETCH,
    COREWEBVIEW2_WEB_RESOURCE_CONTEXT_PING,
    COREWEBVIEW2_WEB_RESOURCE_CONTEXT_OTHER,
];

const PIXEL: [u8; 43] = [
    0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x01, 0x00, 0x01, 0x00, 0x80, 0x00, 0x00, 0x00, 0x00, 0x00, 0xff, 0xff, 0xff, 0x21, 0xf9, 0x04,
    0x01, 0x00, 0x00, 0x00, 0x00, 0x2c, 0x00, 0x00, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0x02, 0x02, 0x44, 0x01, 0x00, 0x3b,
];

thread_local! {
    static SCRIPTS: RefCell<std::collections::HashMap<usize, (u64, Option<String>)>> = RefCell::new(Default::default());
}

pub fn page_script(view: &WebView, script: Option<&'static str>) {
    let core = view.webview();
    let key = core.as_raw() as usize;
    let generation = SCRIPTS.with_borrow_mut(|all| {
        let entry = all.entry(key).or_insert((0, None));
        entry.0 += 1;
        if let Some(id) = entry.1.take() {
            unsafe {
                let _ = core.RemoveScriptToExecuteOnDocumentCreated(&HSTRING::from(id));
            }
        }
        entry.0
    });
    let Some(script) = script else { return };
    let target = core.clone();
    unsafe {
        let _ = core.AddScriptToExecuteOnDocumentCreated(
            &HSTRING::from(script),
            &AddScriptToExecuteOnDocumentCreatedCompletedHandler::create(Box::new(move |result, id| {
                if result.is_err() {
                    return Ok(());
                }
                let stale = SCRIPTS.with_borrow_mut(|all| match all.get_mut(&key) {
                    Some(entry) if entry.0 == generation => {
                        entry.1 = Some(id.clone());
                        false
                    }
                    _ => true,
                });
                if stale {
                    let _ = target.RemoveScriptToExecuteOnDocumentCreated(&HSTRING::from(id));
                }
                Ok(())
            })),
        );
    }
}

pub fn forget_script(view: &WebView) {
    let key = view.webview().as_raw() as usize;
    SCRIPTS.with_borrow_mut(|all| all.remove(&key));
}

const DANGEROUS: [&str; 6] = ["ms-msdt", "search-ms", "search", "ms-officecmd", "ms-cxh", "ms-appinstaller"];

fn text(read: impl FnOnce(*mut PWSTR) -> Result<()>) -> Result<String> {
    let mut value = PWSTR::null();
    read(&mut value)?;
    Ok(take_pwstr(value))
}

fn flag(read: impl FnOnce(*mut BOOL) -> Result<()>) -> bool {
    let mut value = BOOL(0);
    read(&mut value).is_ok() && value.as_bool()
}

fn held(key: VIRTUAL_KEY) -> bool {
    unsafe { GetKeyState(key.0 as i32) < 0 }
}

pub fn background_click() -> bool {
    unsafe {
        let middle = GetAsyncKeyState(VK_MBUTTON.0 as i32);
        let ctrl = GetAsyncKeyState(VK_CONTROL.0 as i32) < 0;
        let shift = GetAsyncKeyState(VK_SHIFT.0 as i32) < 0;
        (middle != 0 || ctrl) && !shift
    }
}

fn kind(context: COREWEBVIEW2_WEB_RESOURCE_CONTEXT) -> &'static str {
    match context {
        COREWEBVIEW2_WEB_RESOURCE_CONTEXT_DOCUMENT => "subdocument",
        COREWEBVIEW2_WEB_RESOURCE_CONTEXT_SCRIPT => "script",
        COREWEBVIEW2_WEB_RESOURCE_CONTEXT_IMAGE => "image",
        COREWEBVIEW2_WEB_RESOURCE_CONTEXT_MEDIA => "media",
        COREWEBVIEW2_WEB_RESOURCE_CONTEXT_XML_HTTP_REQUEST => "xmlhttprequest",
        COREWEBVIEW2_WEB_RESOURCE_CONTEXT_FETCH => "xmlhttprequest",
        COREWEBVIEW2_WEB_RESOURCE_CONTEXT_PING => "ping",
        _ => "other",
    }
}

fn bare(url: &str) -> &str {
    url.split('#').next().unwrap_or(url)
}

pub fn attach(view: &WebView, id: u64, proxy: &Proxy, shared: &Rc<Shared>, first: &str) -> Result<()> {
    let core = view.webview();
    let controller = view.controller();
    let mut token = 0i64;
    let page = Rc::new(RefCell::new(first.to_string()));
    let send = {
        let proxy = proxy.clone();
        move |note| {
            let _ = proxy.send_event(Event::Page(id, note));
        }
    };

    unsafe {
        if let Ok(settings) = core.Settings().and_then(|s| s.cast::<ICoreWebView2Settings9>()) {
            settings.SetIsNonClientRegionSupportEnabled(false)?;
        }
        let target = page.clone();
        core.add_NavigationStarting(
            &NavigationStartingEventHandler::create(Box::new(move |_, args| {
                if let Some(args) = args {
                    *target.borrow_mut() = text(|p| args.Uri(p))?;
                }
                Ok(())
            })),
            &mut token,
        )?;

        let (say, target) = (send.clone(), page.clone());
        core.add_SourceChanged(
            &SourceChangedEventHandler::create(Box::new(move |core, _| {
                let Some(core) = core else { return Ok(()) };
                let url = text(|p| core.Source(p))?;
                *target.borrow_mut() = url.clone();
                say(Note::Address {
                    url,
                    back: flag(|p| core.CanGoBack(p)),
                    forward: flag(|p| core.CanGoForward(p)),
                });
                Ok(())
            })),
            &mut token,
        )?;

        let say = send.clone();
        core.add_HistoryChanged(
            &HistoryChangedEventHandler::create(Box::new(move |core, _| {
                let Some(core) = core else { return Ok(()) };
                say(Note::Address {
                    url: text(|p| core.Source(p))?,
                    back: flag(|p| core.CanGoBack(p)),
                    forward: flag(|p| core.CanGoForward(p)),
                });
                Ok(())
            })),
            &mut token,
        )?;

        let say = send.clone();
        core.add_ContainsFullScreenElementChanged(
            &ContainsFullScreenElementChangedEventHandler::create(Box::new(move |core, _| {
                let Some(core) = core else { return Ok(()) };
                say(Note::Fullscreen(flag(|p| core.ContainsFullScreenElement(p))));
                Ok(())
            })),
            &mut token,
        )?;

        let say = send.clone();
        core.add_WindowCloseRequested(
            &WindowCloseRequestedEventHandler::create(Box::new(move |_, _| {
                say(Note::Closed);
                Ok(())
            })),
            &mut token,
        )?;

        let say = send.clone();
        core.add_ProcessFailed(
            &ProcessFailedEventHandler::create(Box::new(move |_, args| {
                let Some(args) = args else { return Ok(()) };
                let mut kind = COREWEBVIEW2_PROCESS_FAILED_KIND::default();
                args.ProcessFailedKind(&mut kind)?;
                if kind == COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED
                    || kind == COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED
                {
                    say(Note::Crashed);
                }
                Ok(())
            })),
            &mut token,
        )?;

        if let Ok(core) = core.cast::<ICoreWebView2_15>() {
            let say = send.clone();
            let source = core.clone();
            core.add_FaviconChanged(
                &FaviconChangedEventHandler::create(Box::new(move |_, _| {
                    say(Note::Icon(text(|p| source.FaviconUri(p))?));
                    Ok(())
                })),
                &mut token,
            )?;
        }

        if let Ok(core) = core.cast::<ICoreWebView2_8>() {
            let source = core.clone();
            let say = send.clone();
            let tell = Rc::new(move || {
                say(Note::Audio {
                    playing: flag(|p| source.IsDocumentPlayingAudio(p)),
                    muted: flag(|p| source.IsMuted(p)),
                })
            });
            let other = tell.clone();
            core.add_IsDocumentPlayingAudioChanged(
                &IsDocumentPlayingAudioChangedEventHandler::create(Box::new(move |_, _| {
                    tell();
                    Ok(())
                })),
                &mut token,
            )?;
            core.add_IsMutedChanged(
                &IsMutedChangedEventHandler::create(Box::new(move |_, _| {
                    other();
                    Ok(())
                })),
                &mut token,
            )?;
        }

        if let Ok(core) = core.cast::<ICoreWebView2_18>() {
            core.add_LaunchingExternalUriScheme(
                &LaunchingExternalUriSchemeEventHandler::create(Box::new(move |_, args| {
                    let Some(args) = args else { return Ok(()) };
                    let uri = text(|p| args.Uri(p))?.to_lowercase();
                    let scheme = uri.split(':').next().unwrap_or("");
                    if DANGEROUS.contains(&scheme) {
                        args.SetCancel(true)?;
                    }
                    Ok(())
                })),
                &mut token,
            )?;
        }

        let keys_proxy = proxy.clone();
        controller.add_AcceleratorKeyPressed(
            &AcceleratorKeyPressedEventHandler::create(Box::new(move |_, args| {
                let Some(args) = args else { return Ok(()) };
                let mut event = COREWEBVIEW2_KEY_EVENT_KIND::default();
                args.KeyEventKind(&mut event)?;
                if event != COREWEBVIEW2_KEY_EVENT_KIND_KEY_DOWN
                    && event != COREWEBVIEW2_KEY_EVENT_KIND_SYSTEM_KEY_DOWN
                {
                    return Ok(());
                }
                let mut key = 0u32;
                args.VirtualKey(&mut key)?;
                let action = keys::command(key, held(VK_CONTROL), held(VK_SHIFT), held(VK_MENU));
                if let Some(action) = action.filter(|a| !a.native()) {
                    args.SetHandled(true)?;
                    let _ = keys_proxy.send_event(Event::Key(action));
                }
                Ok(())
            })),
            &mut token,
        )?;
    }
    quiet(&core, shared)?;
    if shared.armor.get() == Armor::On {
        linked(&core, &send, shared)?;
    } else {
        cosmetic(&core, shared, page.clone())?;
        guard(view, &send, shared, page)?;
    }
    downloads(&core, id, &send, shared)
}

fn linked(core: &ICoreWebView2, send: &(impl Fn(Note) + Clone + 'static), shared: &Shared) -> Result<()> {
    let say = send.clone();
    let mut token = 0i64;
    unsafe {
        core.AddScriptToExecuteOnDocumentCreated(
            &HSTRING::from(&shared.link),
            &AddScriptToExecuteOnDocumentCreatedCompletedHandler::create(Box::new(|_, _| Ok(()))),
        )?;
        core.add_WebMessageReceived(
            &WebMessageReceivedEventHandler::create(Box::new(move |_, args| {
                let Some(args) = args else { return Ok(()) };
                match bundle::word(&text(|p| args.WebMessageAsJson(p))?) {
                    Some(Word::Count { count }) => say(Note::Count(count)),
                    Some(Word::Verdict { popup, ad }) => say(Note::Verdict { popup, ad }),
                    Some(Word::Plain(word)) if word == "leave" => {
                        if text(|p| args.Source(p))?.starts_with(&bundle::address("")) {
                            say(Note::Leave);
                        }
                    }
                    _ => {}
                }
                Ok(())
            })),
            &mut token,
        )
    }
}

pub fn post(view: &WebView, message: &str) -> Result<()> {
    unsafe { view.webview().PostWebMessageAsJson(&HSTRING::from(message)) }
}

#[derive(serde::Deserialize)]
struct Seen {
    #[serde(rename = "crystalCosmetic")]
    marker: u8,
    #[serde(default)]
    first: bool,
    #[serde(default)]
    classes: Vec<String>,
    #[serde(default)]
    ids: Vec<String>,
}

fn cosmetic(core: &ICoreWebView2, shared: &Rc<Shared>, page: Rc<RefCell<String>>) -> Result<()> {
    let shared = shared.clone();
    let mut token = 0i64;
    unsafe {
        let _ = core.AddScriptToExecuteOnDocumentCreated(
            &HSTRING::from(crate::page::COSMETIC),
            &AddScriptToExecuteOnDocumentCreatedCompletedHandler::create(Box::new(|_, _| Ok(()))),
        );
        core.add_WebMessageReceived(
            &WebMessageReceivedEventHandler::create(Box::new(move |sender, args| {
                let (Some(sender), Some(args)) = (sender, args) else { return Ok(()) };
                let raw = text(|p| args.WebMessageAsJson(p))?;
                if raw.len() > 400_000 || !raw.contains("crystalCosmetic") {
                    return Ok(());
                }
                let Ok(seen) = serde_json::from_str::<Seen>(&raw) else { return Ok(()) };
                if seen.marker != 1 {
                    return Ok(());
                }
                let page = page.borrow().clone();
                if !Shield::guards(&shared.settings.borrow(), &page) {
                    return Ok(());
                }
                let css = shared.shield.borrow().hidden(&page, &seen.classes, &seen.ids, seen.first);
                if css.is_empty() {
                    return Ok(());
                }
                let payload = serde_json::to_string(&css).unwrap_or_default();
                let script = format!("(()=>{{const s=document.createElement('style');s.textContent={payload};(document.head||document.documentElement).append(s)}})()");
                let _ = sender.ExecuteScript(&HSTRING::from(script), &ExecuteScriptCompletedHandler::create(Box::new(|_, _| Ok(()))));
                Ok(())
            })),
            &mut token,
        )
    }
}

fn quiet(core: &ICoreWebView2, shared: &Rc<Shared>) -> Result<()> {
    let shared = shared.clone();
    let mut token = 0i64;
    unsafe {
        core.add_PermissionRequested(
            &PermissionRequestedEventHandler::create(Box::new(move |_, args| {
                let Some(args) = args else { return Ok(()) };
                let mut kind = COREWEBVIEW2_PERMISSION_KIND::default();
                args.PermissionKind(&mut kind)?;
                if kind == COREWEBVIEW2_PERMISSION_KIND_NOTIFICATIONS && shared.settings.borrow().quiet_prompts {
                    args.SetState(COREWEBVIEW2_PERMISSION_STATE_DENY)?;
                }
                Ok(())
            })),
            &mut token,
        )
    }
}

fn guard(
    view: &WebView,
    send: &(impl Fn(Note) + Clone + 'static),
    shared: &Rc<Shared>,
    page: Rc<RefCell<String>>,
) -> Result<()> {
    let core = view.webview();
    let environment = view.environment();
    let all = w!("*");
    let mut token = 0i64;
    unsafe {
        let wide = core.cast::<ICoreWebView2_22>();
        for context in CHECKED {
            match &wide {
                Ok(core) => core.AddWebResourceRequestedFilterWithRequestSourceKinds(
                    all,
                    context,
                    COREWEBVIEW2_WEB_RESOURCE_REQUEST_SOURCE_KINDS_ALL,
                )?,
                Err(_) => core.AddWebResourceRequestedFilter(all, context)?,
            }
        }
        let (say, shared) = (send.clone(), shared.clone());
        core.add_WebResourceRequested(
            &WebResourceRequestedEventHandler::create(Box::new(move |_, args| {
                let Some(args) = args else { return Ok(()) };
                let page = page.borrow();
                if !Shield::guards(&shared.settings.borrow(), &page) {
                    return Ok(());
                }
                let request = args.Request()?;
                let uri = text(|p| request.Uri(p))?;
                let mut context = COREWEBVIEW2_WEB_RESOURCE_CONTEXT::default();
                args.ResourceContext(&mut context)?;
                let main = context == COREWEBVIEW2_WEB_RESOURCE_CONTEXT_DOCUMENT
                    && bare(&uri) == bare(&page);
                if main || !address::is_web(&uri) {
                    return Ok(());
                }
                let kind = kind(context);
                if shared.shield.borrow().blocks(&uri, &page, kind) {
                    let (body, headers) = match kind {
                        "image" => (SHCreateMemStream(Some(&PIXEL)), w!("Content-Type: image/gif\r\nAccess-Control-Allow-Origin: *")),
                        "script" => (None, w!("Content-Type: text/javascript\r\nAccess-Control-Allow-Origin: *")),
                        "xmlhttprequest" => (SHCreateMemStream(Some(b"{}")), w!("Content-Type: application/json\r\nAccess-Control-Allow-Origin: *")),
                        _ => (None, w!("Content-Type: text/plain\r\nAccess-Control-Allow-Origin: *")),
                    };
                    let response = environment.CreateWebResourceResponse(body.as_ref(), 200, w!("OK"), headers)?;
                    args.SetResponse(&response)?;
                    say(Note::Blocked);
                }
                Ok(())
            })),
            &mut token,
        )
    }
}

fn describe(operation: &ICoreWebView2DownloadOperation, id: u64, tab: u64) -> Result<Download> {
    unsafe {
        let path = text(|p| operation.ResultFilePath(p))?;
        let (mut received, mut total) = (0i64, 0i64);
        operation.BytesReceived(&mut received)?;
        let _ = operation.TotalBytesToReceive(&mut total);
        let mut state = COREWEBVIEW2_DOWNLOAD_STATE::default();
        operation.State(&mut state)?;
        Ok(Download {
            id,
            tab,
            name: Path::new(&path)
                .file_name()
                .map_or_else(String::new, |n| n.to_string_lossy().into_owned()),
            path,
            received,
            total,
            native: false,
            state: match state {
                COREWEBVIEW2_DOWNLOAD_STATE_COMPLETED => "done",
                COREWEBVIEW2_DOWNLOAD_STATE_INTERRUPTED => "failed",
                _ => "active",
            },
        })
    }
}

pub const RISKY: [&str; 18] = [".exe", ".msi", ".msix", ".msixbundle", ".appx", ".appxbundle", ".bat", ".cmd", ".com", ".scr", ".ps1", ".vbs", ".js", ".jar", ".reg", ".hta", ".dll", ".lnk"];

thread_local! {
    static OPERATIONS: RefCell<Vec<(u64, ICoreWebView2DownloadOperation)>> = const { RefCell::new(Vec::new()) };
}

pub fn download_dialog(view: &WebView) {
    if let Ok(core) = view.webview().cast::<ICoreWebView2_9>() {
        unsafe {
            let _ = core.SetDefaultDownloadDialogCornerAlignment(COREWEBVIEW2_DEFAULT_DOWNLOAD_DIALOG_CORNER_ALIGNMENT_TOP_RIGHT);
            let _ = core.SetDefaultDownloadDialogMargin(POINT { x: 14, y: 10 });
            let _ = core.OpenDefaultDownloadDialog();
        }
    }
}

pub fn cancel_download(id: u64) {
    let found = OPERATIONS.with_borrow(|all| all.iter().find(|o| o.0 == id).map(|o| o.1.clone()));
    if let Some(operation) = found {
        unsafe {
            let _ = operation.Cancel();
        }
    }
}

fn downloads(
    core: &ICoreWebView2,
    tab: u64,
    send: &(impl Fn(Note) + Clone + 'static),
    shared: &Rc<Shared>,
) -> Result<()> {
    let core: ICoreWebView2_4 = core.cast()?;
    let (say, shared) = (send.clone(), shared.clone());
    let mut token = 0i64;
    unsafe {
        core.add_DownloadStarting(
            &DownloadStartingEventHandler::create(Box::new(move |_, args| {
                let Some(args) = args else { return Ok(()) };
                let operation = args.DownloadOperation()?;
                let path = text(|p| operation.ResultFilePath(p)).unwrap_or_default().to_lowercase();
                let native = RISKY.iter().any(|ext| path.ends_with(ext));
                args.SetHandled(!native)?;
                let id = shared.downloads.get() + 1;
                shared.downloads.set(id);
                OPERATIONS.with_borrow_mut(|all| all.push((id, operation.clone())));
                let mut first = describe(&operation, id, tab)?;
                first.native = native;
                say(Note::Download(first));
                let mut token = 0i64;
                let progress = say.clone();
                let last = std::cell::Cell::new(std::time::Instant::now());
                operation.add_BytesReceivedChanged(
                    &BytesReceivedChangedEventHandler::create(Box::new(move |operation, _| {
                        let Some(operation) = operation else { return Ok(()) };
                        if last.get().elapsed().as_millis() > 250 {
                            last.set(std::time::Instant::now());
                            progress(Note::Download(describe(&operation, id, tab)?));
                        }
                        Ok(())
                    })),
                    &mut token,
                )?;
                let finish = say.clone();
                operation.add_StateChanged(
                    &StateChangedEventHandler::create(Box::new(move |operation, _| {
                        let Some(operation) = operation else { return Ok(()) };
                        let download = describe(&operation, id, tab)?;
                        if download.state != "active" {
                            OPERATIONS.with_borrow_mut(|all| all.retain(|o| o.0 != id));
                        }
                        finish(Note::Download(download));
                        Ok(())
                    })),
                    &mut token,
                )?;
                Ok(())
            })),
            &mut token,
        )
    }
}

pub fn mute(view: &WebView, muted: bool) {
    if let Ok(core) = view.webview().cast::<ICoreWebView2_8>() {
        unsafe {
            let _ = core.SetIsMuted(muted);
        }
    }
}

pub fn stop(view: &WebView) {
    unsafe {
        let _ = view.webview().Stop();
    }
}

pub fn hard_reload(view: &WebView) {
    unsafe {
        let _ = view.webview().CallDevToolsProtocolMethod(
            w!("Page.reload"),
            w!("{\"ignoreCache\":true}"),
            &CallDevToolsProtocolMethodCompletedHandler::create(Box::new(|_, _| Ok(()))),
        );
    }
}

pub fn zoom(view: &WebView, by: f64) {
    unsafe {
        let controller = view.controller();
        let mut now = 1.0;
        let _ = controller.ZoomFactor(&mut now);
        let next = if by == 0.0 { 1.0 } else { (now * by).clamp(0.25, 5.0) };
        let _ = controller.SetZoomFactor(next);
    }
}

pub fn devtools(view: &WebView) {
    unsafe {
        let _ = view.webview().OpenDevToolsWindow();
    }
}

pub fn find(view: &WebView) {
    let _ = view.focus();
    let press = |key: VIRTUAL_KEY, flags: KEYBD_EVENT_FLAGS| INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 {
            ki: KEYBDINPUT { wVk: key, dwFlags: flags, ..Default::default() },
        },
    };
    let keys = [
        press(VK_CONTROL, KEYBD_EVENT_FLAGS(0)),
        press(VK_F, KEYBD_EVENT_FLAGS(0)),
        press(VK_F, KEYEVENTF_KEYUP),
        press(VK_CONTROL, KEYEVENTF_KEYUP),
    ];
    unsafe {
        SendInput(&keys, std::mem::size_of::<INPUT>() as i32);
    }
}

pub fn round(view: &WebView, radius: i32) {
    use windows::Win32::Graphics::Gdi::{CreateRoundRectRgn, SetWindowRgn};
    use windows::Win32::UI::HiDpi::GetDpiForWindow;
    use windows::Win32::UI::WindowsAndMessaging::GetClientRect;
    unsafe {
        let hwnd = view.hwnd();
        let mut rect = RECT::default();
        if GetClientRect(hwnd, &mut rect).is_err() || rect.right <= 0 || rect.bottom <= 0 {
            return;
        }
        let dpi = GetDpiForWindow(hwnd).max(96) as i32;
        let corner = radius * 2 * dpi / 96;
        let region = CreateRoundRectRgn(0, 0, rect.right + 1, rect.bottom + 1, corner, corner);
        if !region.is_invalid() {
            SetWindowRgn(hwnd, Some(region), true);
        }
    }
}

pub fn show_quietly(view: &WebView) {
    unsafe {
        let _ = windows::Win32::UI::WindowsAndMessaging::ShowWindow(view.hwnd(), windows::Win32::UI::WindowsAndMessaging::SW_SHOWNOACTIVATE);
        let _ = view.controller().SetIsVisible(true);
    }
}

pub fn raise(view: &WebView) {
    unsafe {
        let flags = SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE;
        let _ = SetWindowPos(view.hwnd(), Some(HWND_TOP), 0, 0, 0, 0, flags);
    }
}

pub fn pick_folder() -> Option<std::path::PathBuf> {
    unsafe {
        let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
        let dialog: IFileOpenDialog = CoCreateInstance(&FileOpenDialog, None, CLSCTX_INPROC_SERVER).ok()?;
        dialog.SetOptions(dialog.GetOptions().ok()? | FOS_PICKFOLDERS).ok()?;
        dialog.SetTitle(w!("Папка с распакованным расширением")).ok()?;
        dialog.Show(None).ok()?;
        let name = dialog.GetResult().ok()?.GetDisplayName(SIGDN_FILESYSPATH).ok()?;
        let path = name.to_string().ok();
        CoTaskMemFree(Some(name.0 as *const _));
        path.map(Into::into)
    }
}

fn profile(view: &WebView) -> Result<ICoreWebView2Profile7> {
    unsafe { view.webview().cast::<ICoreWebView2_13>()?.Profile()?.cast() }
}

pub fn list_extensions(view: &WebView, done: impl Fn(Vec<(String, String, bool)>) + 'static) -> Result<()> {
    with_extensions(view, move |all| {
        done(
            all.iter()
                .filter_map(|e| unsafe {
                    Some((text(|p| e.Id(p)).ok()?, text(|p| e.Name(p)).ok()?, flag(|p| e.IsEnabled(p))))
                })
                .collect(),
        )
    })
}

fn with_extensions(view: &WebView, done: impl Fn(Vec<ICoreWebView2BrowserExtension>) + 'static) -> Result<()> {
    unsafe {
        profile(view)?.GetBrowserExtensions(&ProfileGetBrowserExtensionsCompletedHandler::create(Box::new(
            move |result, list| {
                result?;
                let Some(list) = list else { return Ok(()) };
                let mut count = 0u32;
                list.Count(&mut count)?;
                done((0..count).filter_map(|i| list.GetValueAtIndex(i).ok()).collect());
                Ok(())
            },
        )))
    }
}

pub fn add_extension(
    view: &WebView,
    folder: &Path,
    done: impl Fn(std::result::Result<String, String>) + 'static,
) -> Result<()> {
    install(&profile(view)?, folder, done)
}

fn install(
    profile: &ICoreWebView2Profile7,
    folder: &Path,
    done: impl Fn(std::result::Result<String, String>) + 'static,
) -> Result<()> {
    unsafe {
        profile.AddBrowserExtension(
            &HSTRING::from(folder),
            &ProfileAddBrowserExtensionCompletedHandler::create(Box::new(move |result, extension| {
                done(match (result, extension) {
                    (Ok(()), Some(extension)) => text(|p| extension.Id(p)).map_err(|e| e.message()),
                    (Err(error), _) => Err(error.message()),
                    _ => Err("WebView2 не ответил".into()),
                });
                Ok(())
            })),
        )
    }
}

pub fn ensure_extension(
    view: &WebView,
    folder: &Path,
    id: &'static str,
    fresh: bool,
    done: impl Fn(std::result::Result<bool, String>) + Clone + 'static,
) -> Result<()> {
    let added = {
        let done = done.clone();
        move |result: std::result::Result<String, String>| done(result.map(|_| true))
    };
    if fresh {
        return add_extension(view, folder, added);
    }
    let home = profile(view)?;
    let folder = folder.to_path_buf();
    with_extensions(view, move |all| {
        let ready = all.iter().any(|e| unsafe { text(|p| e.Id(p)).is_ok_and(|i| i == id) && flag(|p| e.IsEnabled(p)) });
        if ready {
            return done(Ok(false));
        }
        if let Err(error) = install(&home, &folder, added.clone()) {
            done(Err(error.message()));
        }
    })
}

pub fn switch_extension(view: &WebView, id: &str, on: Option<bool>, done: impl Fn() + Clone + 'static) -> Result<()> {
    let id = id.to_string();
    with_extensions(view, move |all| {
        let found = all.into_iter().find(|e| unsafe { text(|p| e.Id(p)) }.is_ok_and(|i| i == id));
        let Some(extension) = found else { return };
        let done = done.clone();
        unsafe {
            let _ = match on {
                Some(on) => extension.Enable(
                    on,
                    &BrowserExtensionEnableCompletedHandler::create(Box::new(move |_| {
                        done();
                        Ok(())
                    })),
                ),
                None => extension.Remove(&BrowserExtensionRemoveCompletedHandler::create(Box::new(
                    move |_| {
                        done();
                        Ok(())
                    },
                ))),
            };
        }
    })
}

pub fn pictures() -> Option<std::path::PathBuf> {
    unsafe {
        let found = SHGetKnownFolderPath(&FOLDERID_Pictures, KF_FLAG_DEFAULT, None).ok()?;
        let path = found.to_string().ok();
        CoTaskMemFree(Some(found.0 as *const _));
        path.map(Into::into)
    }
}

pub fn stamp() -> String {
    let t = unsafe { GetLocalTime() };
    format!("{:04}-{:02}-{:02} {:02}-{:02}-{:02}", t.wYear, t.wMonth, t.wDay, t.wHour, t.wMinute, t.wSecond)
}

pub fn capture(view: &WebView, path: &Path, done: impl FnOnce(bool) + 'static) -> Result<()> {
    use windows::Win32::System::Com::{STGM_CREATE, STGM_WRITE};
    unsafe {
        let stream = SHCreateStreamOnFileEx(&HSTRING::from(path), (STGM_CREATE | STGM_WRITE).0, 0x80, true, None)?;
        let keep = stream.clone();
        view.webview().CapturePreview(
            COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_PNG,
            &stream,
            &CapturePreviewCompletedHandler::create(Box::new(move |result| {
                let _ = keep.Commit(windows::Win32::System::Com::STGC_DEFAULT);
                drop(keep);
                done(result.is_ok());
                Ok(())
            })),
        )
    }
}

struct Net(*mut core::ffi::c_void);

impl Drop for Net {
    fn drop(&mut self) {
        if !self.0.is_null() {
            unsafe {
                let _ = windows::Win32::Networking::WinHttp::WinHttpCloseHandle(self.0);
            }
        }
    }
}

pub fn post_json(host: &str, path: &str, agent: &str, headers: &str, body: &str) -> std::result::Result<(u16, String), String> {
    let (status, bytes) = http("POST", host, path, agent, headers, body.as_bytes(), 1_000_000)?;
    Ok((status, String::from_utf8_lossy(&bytes).into_owned()))
}

pub fn get(url: &str, agent: &str, limit: usize) -> std::result::Result<(u16, Vec<u8>), String> {
    let parsed = url::Url::parse(url).map_err(|e| e.to_string())?;
    if parsed.scheme() != "https" {
        return Err("нужен https".into());
    }
    let host = parsed.host_str().ok_or("нет адреса")?;
    let path = match parsed.query() {
        Some(query) => format!("{}?{query}", parsed.path()),
        None => parsed.path().to_string(),
    };
    http("GET", host, &path, agent, "", &[], limit)
}

fn http(method: &str, host: &str, path: &str, agent: &str, headers: &str, body: &[u8], limit: usize) -> std::result::Result<(u16, Vec<u8>), String> {
    use windows::Win32::Networking::WinHttp::*;
    use windows::core::PCWSTR;
    let fail = |what: &str| format!("{what}: {}", windows::core::Error::from_thread().message());
    unsafe {
        let session = Net(WinHttpOpen(&HSTRING::from(agent), WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY, PCWSTR::null(), PCWSTR::null(), 0));
        if session.0.is_null() {
            return Err(fail("сеть недоступна"));
        }
        let _ = WinHttpSetTimeouts(session.0, 10_000, 10_000, 15_000, 30_000);
        let connect = Net(WinHttpConnect(session.0, &HSTRING::from(host), INTERNET_DEFAULT_HTTPS_PORT, 0));
        if connect.0.is_null() {
            return Err(fail("нет соединения"));
        }
        let request = Net(WinHttpOpenRequest(connect.0, &HSTRING::from(method), &HSTRING::from(path), PCWSTR::null(), PCWSTR::null(), std::ptr::null(), WINHTTP_FLAG_SECURE));
        if request.0.is_null() {
            return Err(fail("запрос не создан"));
        }
        let headers: Vec<u16> = headers.encode_utf16().collect();
        let extra = if headers.is_empty() { None } else { Some(headers.as_slice()) };
        let data = if body.is_empty() { None } else { Some(body.as_ptr() as *const _) };
        WinHttpSendRequest(request.0, extra, data, body.len() as u32, body.len() as u32, 0).map_err(|e| e.message())?;
        WinHttpReceiveResponse(request.0, std::ptr::null_mut()).map_err(|e| e.message())?;
        let mut status = 0u32;
        let mut size = std::mem::size_of::<u32>() as u32;
        WinHttpQueryHeaders(request.0, WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER, PCWSTR::null(), Some(&mut status as *mut u32 as *mut _), &mut size, std::ptr::null_mut())
            .map_err(|e| e.message())?;
        let mut out = Vec::new();
        loop {
            let mut available = 0u32;
            if WinHttpQueryDataAvailable(request.0, &mut available).is_err() || available == 0 {
                break;
            }
            let start = out.len();
            out.resize(start + available as usize, 0);
            let mut read = 0u32;
            if WinHttpReadData(request.0, out[start..].as_mut_ptr() as *mut _, available, &mut read).is_err() {
                return Err(fail("связь оборвалась"));
            }
            out.truncate(start + read as usize);
            if out.len() > limit {
                return Err("ответ слишком большой".into());
            }
        }
        Ok((status as u16, out))
    }
}

pub fn wait_for(pid: u32) {
    unsafe {
        if let Ok(process) = OpenProcess(PROCESS_SYNCHRONIZE, false, pid) {
            let _ = WaitForSingleObject(process, 15_000);
            let _ = CloseHandle(process);
        }
    }
}

pub fn fetch(url: &str, to: &Path) -> bool {
    unsafe { URLDownloadToFileW(None, &HSTRING::from(url), &HSTRING::from(to), 0, None).is_ok() }
}

pub fn low_memory() -> bool {
    let mut status = MEMORYSTATUSEX {
        dwLength: std::mem::size_of::<MEMORYSTATUSEX>() as u32,
        ..Default::default()
    };
    unsafe { GlobalMemoryStatusEx(&mut status).is_ok() && status.dwMemoryLoad >= 88 }
}

pub fn launch(path: &Path) {
    unsafe {
        let _ = windows::Win32::UI::Shell::ShellExecuteW(None, w!("open"), &HSTRING::from(path.as_os_str()), windows::core::PCWSTR::null(), windows::core::PCWSTR::null(), windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL);
    }
}

pub fn reveal(path: &Path) {
    use std::os::windows::process::CommandExt;
    let _ = std::process::Command::new("explorer.exe")
        .raw_arg(format!("/select,\"{}\"", path.display()))
        .spawn();
}

pub fn alive(pid: u32) -> bool {
    use windows::Win32::System::Threading::{GetExitCodeProcess, PROCESS_QUERY_LIMITED_INFORMATION};
    unsafe {
        let Ok(process) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) else { return false };
        let mut code = 0u32;
        let running = GetExitCodeProcess(process, &mut code).is_ok() && code == 259;
        let _ = CloseHandle(process);
        running
    }
}

pub fn main_running() -> bool {
    use windows::Win32::System::Threading::{OpenEventW, SYNCHRONIZATION_SYNCHRONIZE};
    unsafe {
        match OpenEventW(SYNCHRONIZATION_SYNCHRONIZE, false, w!("Local\\CrystalBrowserWake")) {
            Ok(event) => {
                let _ = CloseHandle(event);
                true
            }
            Err(_) => false,
        }
    }
}

pub fn single(dir: &Path, url: Option<&str>, wake: impl Fn() + Send + 'static) -> bool {
    unsafe {
        let Ok(event) = CreateEventW(None, false, false, w!("Local\\CrystalBrowserWake")) else {
            return true;
        };
        if GetLastError() == ERROR_ALREADY_EXISTS {
            if let Some(url) = url {
                let _ = std::fs::write(dir.join("open.txt"), url);
            }
            let _ = AllowSetForegroundWindow(ASFW_ANY);
            let _ = SetEvent(event);
            return false;
        }
        let event = event.0 as isize;
        std::thread::spawn(move || {
            while WaitForSingleObject(HANDLE(event as *mut _), INFINITE) == WAIT_OBJECT_0 {
                wake();
            }
        });
        true
    }
}

const CLASS: &str = r"Software\Classes\CrystalHTML";
const CLIENT: &str = r"Software\Clients\StartMenuInternet\Crystal";

const RUN: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
const APPROVED: &str = r"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run";

fn reg_bytes(path: &str, name: &str) -> Option<Vec<u8>> {
    use windows::Win32::System::Registry::*;
    unsafe {
        let mut key = HKEY::default();
        if RegOpenKeyExW(HKEY_CURRENT_USER, &HSTRING::from(path), None, KEY_READ, &mut key).is_err() {
            return None;
        }
        let mut buffer = vec![0u8; 4096];
        let mut size = buffer.len() as u32;
        let result = RegQueryValueExW(key, &HSTRING::from(name), None, None, Some(buffer.as_mut_ptr()), Some(&mut size));
        let _ = RegCloseKey(key);
        if result.is_err() {
            return None;
        }
        buffer.truncate(size as usize);
        Some(buffer)
    }
}

fn reg_put(path: &str, name: &str, kind: windows::Win32::System::Registry::REG_VALUE_TYPE, data: &[u8]) {
    use windows::Win32::System::Registry::*;
    unsafe {
        let mut key = HKEY::default();
        if RegCreateKeyExW(HKEY_CURRENT_USER, &HSTRING::from(path), None, windows::core::PCWSTR::null(), REG_OPTION_NON_VOLATILE, KEY_WRITE, None, &mut key, None).is_err() {
            return;
        }
        let _ = RegSetValueExW(key, &HSTRING::from(name), None, kind, Some(data));
        let _ = RegCloseKey(key);
    }
}

fn startup_command() -> Option<String> {
    std::env::current_exe().ok().map(|exe| format!("\"{}\" --startup", exe.display()))
}

pub fn ensure_startup() {
    let Some(command) = startup_command() else { return };
    let wide: Vec<u8> = command.encode_utf16().chain(Some(0)).flat_map(|u| u.to_le_bytes()).collect();
    if reg_bytes(APPROVED, "Crystal").is_none() {
        set_startup(false);
    }
    if reg_bytes(RUN, "Crystal").as_deref() != Some(wide.as_slice()) {
        reg_put(RUN, "Crystal", windows::Win32::System::Registry::REG_SZ, &wide);
    }
}

pub fn startup_enabled() -> bool {
    reg_bytes(RUN, "Crystal").is_some() && reg_bytes(APPROVED, "Crystal").is_none_or(|flag| flag.first().is_some_and(|b| b & 1 == 0))
}

pub fn set_startup(on: bool) {
    let mut data = vec![if on { 2u8 } else { 3u8 }, 0, 0, 0];
    let time = if on { 0u64 } else {
        let now = unsafe { windows::Win32::System::SystemInformation::GetSystemTimeAsFileTime() };
        (u64::from(now.dwHighDateTime) << 32) | u64::from(now.dwLowDateTime)
    };
    data.extend_from_slice(&time.to_le_bytes());
    if on {
        ensure_run_value();
    }
    reg_put(APPROVED, "Crystal", windows::Win32::System::Registry::REG_BINARY, &data);
}

fn ensure_run_value() {
    if let Some(command) = startup_command() {
        let wide: Vec<u8> = command.encode_utf16().chain(Some(0)).flat_map(|u| u.to_le_bytes()).collect();
        reg_put(RUN, "Crystal", windows::Win32::System::Registry::REG_SZ, &wide);
    }
}

fn reg_text(path: &str, name: &str, value: &str) {
    use windows::Win32::System::Registry::*;
    unsafe {
        let mut key = HKEY::default();
        if RegCreateKeyExW(HKEY_CURRENT_USER, &HSTRING::from(path), None, windows::core::PCWSTR::null(), REG_OPTION_NON_VOLATILE, KEY_WRITE, None, &mut key, None).is_err() {
            return;
        }
        let wide: Vec<u8> = value.encode_utf16().chain(Some(0)).flat_map(|unit| unit.to_le_bytes()).collect();
        let name = if name.is_empty() { None } else { Some(HSTRING::from(name)) };
        let _ = match &name {
            Some(name) => RegSetValueExW(key, name, None, REG_SZ, Some(&wide)),
            None => RegSetValueExW(key, windows::core::PCWSTR::null(), None, REG_SZ, Some(&wide)),
        };
        let _ = RegCloseKey(key);
    }
}

fn reg_read(path: &str) -> Option<String> {
    use windows::Win32::System::Registry::*;
    unsafe {
        let mut key = HKEY::default();
        if RegOpenKeyExW(HKEY_CURRENT_USER, &HSTRING::from(path), None, KEY_READ, &mut key).is_err() {
            return None;
        }
        let mut buffer = [0u16; 1024];
        let mut size = (buffer.len() * 2) as u32;
        let result = RegQueryValueExW(key, windows::core::PCWSTR::null(), None, None, Some(buffer.as_mut_ptr() as *mut u8), Some(&mut size));
        let _ = RegCloseKey(key);
        if result.is_err() {
            return None;
        }
        let units = (size as usize / 2).min(buffer.len());
        Some(String::from_utf16_lossy(&buffer[..units]).trim_end_matches('\0').to_string())
    }
}

pub fn ensure_registered() {
    ensure_startup();
    let Ok(exe) = std::env::current_exe() else { return };
    let want = format!("\"{}\" \"%1\"", exe.display());
    if reg_read(&format!(r"{CLASS}\shell\open\command")).as_deref() != Some(want.as_str()) {
        register_browser();
    }
}

pub fn register_browser() {
    let Ok(exe) = std::env::current_exe() else { return };
    let exe = exe.display().to_string();
    let icon = format!("{exe},0");
    let open = format!("\"{exe}\" \"%1\"");
    reg_text(CLASS, "", "Crystal HTML Document");
    reg_text(&format!(r"{CLASS}\Application"), "ApplicationName", "Crystal");
    reg_text(&format!(r"{CLASS}\Application"), "ApplicationIcon", &icon);
    reg_text(&format!(r"{CLASS}\DefaultIcon"), "", &icon);
    reg_text(&format!(r"{CLASS}\shell\open\command"), "", &open);
    reg_text(CLIENT, "", "Crystal");
    reg_text(&format!(r"{CLIENT}\DefaultIcon"), "", &icon);
    reg_text(&format!(r"{CLIENT}\shell\open\command"), "", &format!("\"{exe}\""));
    let caps = format!(r"{CLIENT}\Capabilities");
    reg_text(&caps, "ApplicationName", "Crystal");
    reg_text(&caps, "ApplicationIcon", &icon);
    reg_text(&caps, "ApplicationDescription", "Лёгкий браузер с блокировкой рекламы и VPN");
    reg_text(&format!(r"{caps}\StartMenu"), "StartMenuInternet", "Crystal");
    for scheme in ["http", "https"] {
        reg_text(&format!(r"{caps}\URLAssociations"), scheme, "CrystalHTML");
    }
    for ext in [".htm", ".html", ".shtml", ".xht", ".xhtml", ".svg"] {
        reg_text(&format!(r"{caps}\FileAssociations"), ext, "CrystalHTML");
        reg_text(&format!(r"Software\Classes\{ext}\OpenWithProgids"), "CrystalHTML", "");
    }
    reg_text(r"Software\RegisteredApplications", "Crystal", r"Software\Clients\StartMenuInternet\Crystal\Capabilities");
    unsafe {
        windows::Win32::UI::Shell::SHChangeNotify(windows::Win32::UI::Shell::SHCNE_ASSOCCHANGED, windows::Win32::UI::Shell::SHCNF_IDLIST, None, None);
    }
}

pub fn open_default_apps() {
    unsafe {
        let shown = windows::Win32::UI::Shell::ShellExecuteW(None, w!("open"), w!("ms-settings:defaultapps?registeredAppUser=Crystal"), windows::core::PCWSTR::null(), windows::core::PCWSTR::null(), windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL);
        if (shown.0 as isize) <= 32 {
            let _ = windows::Win32::UI::Shell::ShellExecuteW(None, w!("open"), w!("ms-settings:defaultapps"), windows::core::PCWSTR::null(), windows::core::PCWSTR::null(), windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL);
        }
    }
}

pub fn memory(view: &WebView) -> Option<(u64, u32)> {
    use windows::Win32::System::ProcessStatus::{K32GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS, PROCESS_MEMORY_COUNTERS_EX2};
    use windows::Win32::System::Threading::{OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION};
    let mut pids = vec![std::process::id()];
    unsafe {
        let environment = view.webview().cast::<ICoreWebView2_2>().ok()?.Environment().ok()?.cast::<ICoreWebView2Environment8>().ok()?;
        let infos = environment.GetProcessInfos().ok()?;
        let mut count = 0u32;
        infos.Count(&mut count).ok()?;
        for index in 0..count {
            let Ok(info) = infos.GetValueAtIndex(index) else { continue };
            let mut pid = 0i32;
            if info.ProcessId(&mut pid).is_ok() && pid > 0 {
                pids.push(pid as u32);
            }
        }
    }
    pids.sort_unstable();
    pids.dedup();
    let mut total = 0u64;
    for pid in &pids {
        unsafe {
            let Ok(handle) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, *pid) else { continue };
            let mut counters = PROCESS_MEMORY_COUNTERS_EX2 { cb: std::mem::size_of::<PROCESS_MEMORY_COUNTERS_EX2>() as u32, ..Default::default() };
            if K32GetProcessMemoryInfo(handle, &mut counters as *mut _ as *mut PROCESS_MEMORY_COUNTERS, counters.cb).as_bool() {
                let private = if counters.PrivateWorkingSetSize > 0 { counters.PrivateWorkingSetSize } else { counters.WorkingSetSize };
                total += private as u64;
            }
            let _ = CloseHandle(handle);
        }
    }
    Some((total, pids.len() as u32))
}
