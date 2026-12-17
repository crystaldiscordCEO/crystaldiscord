#![windows_subsystem = "windows"]

#[cfg(not(windows))]
fn main() {}

#[cfg(windows)]
fn main() {
    setup::run();
}

#[cfg(windows)]
mod setup {
    use std::fs;
    use std::io::{self, ErrorKind};
    use std::os::windows::process::CommandExt;
    use std::path::{Path, PathBuf};
    use std::process::Command;

    use windows::Win32::Foundation::{CloseHandle, ERROR_SUCCESS};
    use windows::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows::Win32::System::Threading::{OpenProcess, PROCESS_SYNCHRONIZE, WaitForSingleObject};
    use windows::Win32::UI::Controls::{
        TASKDIALOG_BUTTON, TASKDIALOGCONFIG, TDCBF_CANCEL_BUTTON, TDF_ALLOW_DIALOG_CANCELLATION, TDF_VERIFICATION_FLAG_CHECKED,
        TaskDialogIndirect,
    };
    use windows::Win32::Globalization::GetUserDefaultUILanguage;
    use windows::Win32::System::Com::{
        CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED, CoCreateInstance, CoInitializeEx, CoTaskMemFree, IPersistFile,
    };
    use windows::Win32::System::Registry::{
        HKEY, HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, KEY_READ, KEY_WRITE, REG_DWORD, REG_OPTION_NON_VOLATILE, REG_SZ,
        RegCloseKey, RegCreateKeyExW, RegDeleteKeyValueW, RegDeleteTreeW, RegOpenKeyExW, RegQueryValueExW, RegSetValueExW,
    };
    use windows::Win32::UI::Shell::{
        FOLDERID_Desktop, FOLDERID_Programs, FOLDERID_UserProgramFiles, IShellLinkW, KF_FLAG_DEFAULT, SHCNE_ASSOCCHANGED,
        SHCNF_IDLIST, SHChangeNotify, SHGetKnownFolderPath, ShellExecuteW, ShellLink,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        IDCANCEL, IDRETRY, IDYES, MB_YESNOCANCEL, MB_DEFBUTTON2, MB_ICONERROR, MB_ICONINFORMATION, MB_ICONQUESTION, MB_ICONWARNING, MB_OK,
        MB_RETRYCANCEL, MB_SETFOREGROUND, MB_YESNO, MESSAGEBOX_RESULT, MESSAGEBOX_STYLE, MessageBoxW, SW_SHOWNORMAL,
    };
    use windows::core::{BOOL, GUID, HSTRING, Interface, PCWSTR};

    const EXE: &[u8] = include_bytes!("../payload/crystal.exe");
    const LOADER: &[u8] = include_bytes!("../payload/WebView2Loader.dll");
    const VERSION: &str = env!("CARGO_PKG_VERSION");
    const KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Uninstall\Crystal";
    const RUNTIME: &str = r"Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}";
    const RUNTIME_URL: &str = "https://go.microsoft.com/fwlink/p/?LinkId=2124703";
    const SITE: &str = "https://crystaldiscordceo.github.io/crystaldiscord/browser.html";
    const NO_WINDOW: u32 = 0x0800_0000;

    pub fn run() {
        let args: Vec<String> = std::env::args().skip(1).collect();
        if args.iter().any(|arg| arg == "--uninstall") {
            uninstall();
            return;
        }
        if args.iter().any(|arg| arg == "--update") {
            update(&args);
            return;
        }
        if !runtime()
            && ask(
                say(
                    "Для работы Crystal нужен Microsoft Edge WebView2. В Windows 11 он уже есть, в Windows 10 его иногда нужно поставить.\n\nОткрыть страницу загрузки Microsoft?",
                    "Crystal needs Microsoft Edge WebView2. Windows 11 already has it, Windows 10 sometimes does not.\n\nOpen the Microsoft download page?",
                ),
                MB_YESNO | MB_ICONWARNING,
            ) == IDYES
        {
            open(RUNTIME_URL);
        }
        let Some(default) = welcome() else { return };
        match install() {
            Ok(Some(exe)) => {
                let _ = Command::new(&exe).arg("--register").status();
                if runtime() {
                    start(&exe);
                }
                if default {
                    std::thread::sleep(std::time::Duration::from_millis(2500));
                    open("ms-settings:defaultapps?registeredAppUser=Crystal");
                }
            }
            Ok(None) => {}
            Err(error) => {
                let text = format!("{}\n\n{error}", say("Не удалось установить Crystal.", "Could not install Crystal."));
                ask(&text, MB_OK | MB_ICONERROR);
            }
        }
    }

    fn start(exe: &Path) {
        let mut command = Command::new(exe);
        if let Some(dir) = exe.parent() {
            command.current_dir(dir);
        }
        let _ = command.spawn();
    }

    fn welcome() -> Option<bool> {
        let title = HSTRING::from("Crystal");
        let main = HSTRING::from(format!("{} Crystal {VERSION}", say("Установить", "Install")));
        let content = HSTRING::from(say(
            "Браузер поставится в твою папку пользователя, права администратора не нужны. Ярлыки появятся на рабочем столе и в меню «Пуск».",
            "The browser goes into your user folder, no admin rights needed. Shortcuts appear on the desktop and in the Start menu.",
        ));
        let check = HSTRING::from(say("Сделать Crystal браузером по умолчанию", "Make Crystal the default browser"));
        let footer = HSTRING::from(say(
            "Windows попросит подтвердить выбор в своих параметрах: нажми «Сделать по умолчанию» у Crystal.",
            "Windows will ask you to confirm in its settings: press “Set default” next to Crystal.",
        ));
        let label = HSTRING::from(say("Установить", "Install"));
        let buttons = [TASKDIALOG_BUTTON { nButtonID: 100, pszButtonText: PCWSTR(label.as_ptr()) }];
        let mut config = TASKDIALOGCONFIG {
            cbSize: std::mem::size_of::<TASKDIALOGCONFIG>() as u32,
            dwFlags: TDF_ALLOW_DIALOG_CANCELLATION | TDF_VERIFICATION_FLAG_CHECKED,
            dwCommonButtons: TDCBF_CANCEL_BUTTON,
            pszWindowTitle: PCWSTR(title.as_ptr()),
            pszMainInstruction: PCWSTR(main.as_ptr()),
            pszContent: PCWSTR(content.as_ptr()),
            cButtons: buttons.len() as u32,
            pButtons: buttons.as_ptr(),
            nDefaultButton: 100,
            pszVerificationText: PCWSTR(check.as_ptr()),
            pszFooter: PCWSTR(footer.as_ptr()),
            ..Default::default()
        };
        unsafe {
            if let Ok(module) = GetModuleHandleW(None) {
                config.hInstance = module.into();
                config.Anonymous1.pszMainIcon = PCWSTR(1 as *const u16);
            }
            let mut pressed = 0i32;
            let mut checked = BOOL(0);
            match TaskDialogIndirect(&config, Some(&mut pressed), None, Some(&mut checked)) {
                Ok(()) => (pressed == 100).then_some(checked.as_bool()),
                Err(_) => {
                    let answer = ask(
                        say("Установить Crystal?\n\n«Да»: установить и сделать браузером по умолчанию.\n«Нет»: просто установить.", "Install Crystal?\n\nYes: install and make it the default browser.\nNo: just install."),
                        MB_YESNOCANCEL | MB_ICONQUESTION,
                    );
                    if answer == IDCANCEL { None } else { Some(answer == IDYES) }
                }
            }
        }
    }

    fn update(args: &[String]) {
        let value = |flag: &str| args.iter().position(|a| a == flag).and_then(|i| args.get(i + 1)).cloned();
        if let Some(pid) = value("--after").and_then(|p| p.parse::<u32>().ok()) {
            unsafe {
                if let Ok(process) = OpenProcess(PROCESS_SYNCHRONIZE, false, pid) {
                    let _ = WaitForSingleObject(process, 30_000);
                    let _ = CloseHandle(process);
                }
            }
        }
        let Some(dir) = value("--dir").map(PathBuf::from).or_else(home) else { return };
        let launch = args.iter().any(|a| a == "--launch");
        let mut written = false;
        for _ in 0..40 {
            let result = fs::write(dir.join("crystal.exe"), EXE).and_then(|()| fs::write(dir.join("WebView2Loader.dll"), LOADER));
            match result {
                Ok(()) => {
                    written = true;
                    break;
                }
                Err(error) if busy(&error) => std::thread::sleep(std::time::Duration::from_millis(500)),
                Err(_) => break,
            }
        }
        if written {
            let remover = dir.join("uninstall.exe");
            if remover.exists() {
                if let Ok(me) = std::env::current_exe() {
                    let _ = fs::copy(me, &remover);
                }
                register(&dir);
            }
        } else if launch {
            ask(
                say(
                    "Обновление Crystal не установилось. Скачай новую версию с сайта.",
                    "The Crystal update did not install. Download the new version from the website.",
                ),
                MB_OK | MB_ICONWARNING,
            );
        }
        if launch {
            let exe = dir.join("crystal.exe");
            let mut command = Command::new(&exe);
            command.current_dir(&dir);
            if let Some(pid) = value("--after") {
                command.arg("--after").arg(pid);
            }
            let _ = command.spawn();
        }
    }

    fn install() -> Result<Option<PathBuf>, String> {
        let dir = home().ok_or_else(|| say("Не найдена папка программ.", "Program folder not found.").to_string())?;
        fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        loop {
            match put(&dir) {
                Ok(()) => break,
                Err(error) if busy(&error) => {
                    if !retry() {
                        return Ok(None);
                    }
                }
                Err(error) => return Err(error.to_string()),
            }
        }
        let exe = dir.join("crystal.exe");
        for folder in [known(&FOLDERID_Desktop), known(&FOLDERID_Programs)].into_iter().flatten() {
            let _ = link(&folder.join("Crystal.lnk"), &exe, &dir);
        }
        register(&dir);
        Ok(Some(exe))
    }

    fn put(dir: &Path) -> io::Result<()> {
        fs::write(dir.join("crystal.exe"), EXE)?;
        fs::write(dir.join("WebView2Loader.dll"), LOADER)?;
        let target = dir.join("uninstall.exe");
        let me = std::env::current_exe()?;
        let same = match (fs::canonicalize(&me), fs::canonicalize(&target)) {
            (Ok(a), Ok(b)) => a == b,
            _ => false,
        };
        if !same {
            fs::copy(&me, &target)?;
        }
        Ok(())
    }

    fn uninstall() {
        if ask(say("Удалить Crystal с этого компьютера?", "Remove Crystal from this computer?"), MB_YESNO | MB_ICONQUESTION)
            != IDYES
        {
            return;
        }
        let Some(dir) = home() else { return };
        loop {
            match gone(&dir.join("crystal.exe")) {
                Ok(()) => break,
                Err(error) if busy(&error) => {
                    if !retry() {
                        return;
                    }
                }
                Err(_) => break,
            }
        }
        let _ = gone(&dir.join("WebView2Loader.dll"));
        for folder in [known(&FOLDERID_Desktop), known(&FOLDERID_Programs)].into_iter().flatten() {
            let _ = gone(&folder.join("Crystal.lnk"));
        }
        unsafe {
            for key in [KEY, r"Software\Classes\CrystalHTML", r"Software\Clients\StartMenuInternet\Crystal"] {
                let _ = RegDeleteTreeW(HKEY_CURRENT_USER, &HSTRING::from(key));
            }
            let _ = RegDeleteKeyValueW(HKEY_CURRENT_USER, &HSTRING::from(r"Software\RegisteredApplications"), &HSTRING::from("Crystal"));
            let _ = RegDeleteKeyValueW(HKEY_CURRENT_USER, &HSTRING::from(r"Software\Microsoft\Windows\CurrentVersion\Run"), &HSTRING::from("Crystal"));
            let _ = RegDeleteKeyValueW(HKEY_CURRENT_USER, &HSTRING::from(r"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run"), &HSTRING::from("Crystal"));
            for ext in [".htm", ".html", ".shtml", ".xht", ".xhtml", ".svg"] {
                let path = format!(r"Software\Classes\{ext}\OpenWithProgids");
                let _ = RegDeleteKeyValueW(HKEY_CURRENT_USER, &HSTRING::from(path), &HSTRING::from("CrystalHTML"));
            }
            SHChangeNotify(SHCNE_ASSOCCHANGED, SHCNF_IDLIST, None, None);
        }
        if let Some(data) = std::env::var_os("LOCALAPPDATA").map(|base| PathBuf::from(base).join("Crystal")) {
            if data.exists()
                && ask(
                    say(
                        "Удалить также историю, закладки и настройки Crystal?",
                        "Also delete Crystal history, bookmarks and settings?",
                    ),
                    MB_YESNO | MB_ICONQUESTION | MB_DEFBUTTON2,
                ) == IDYES
            {
                let _ = fs::remove_dir_all(&data);
            }
        }
        ask(say("Crystal удалён.", "Crystal has been removed."), MB_OK | MB_ICONINFORMATION);
        let _ = Command::new("cmd.exe")
            .raw_arg(format!("/d /c ping 127.0.0.1 -n 3 >nul & rmdir /s /q \"{}\"", dir.display()))
            .current_dir(std::env::temp_dir())
            .creation_flags(NO_WINDOW)
            .spawn();
    }

    fn retry() -> bool {
        ask(
            say(
                "Crystal сейчас открыт. Закройте его и нажмите «Повтор».",
                "Crystal is running. Close it and press Retry.",
            ),
            MB_RETRYCANCEL | MB_ICONWARNING,
        ) == IDRETRY
    }

    fn gone(path: &Path) -> io::Result<()> {
        match fs::remove_file(path) {
            Err(error) if error.kind() == ErrorKind::NotFound => Ok(()),
            other => other,
        }
    }

    fn busy(error: &io::Error) -> bool {
        error.kind() == ErrorKind::PermissionDenied || error.raw_os_error() == Some(32)
    }

    fn home() -> Option<PathBuf> {
        known(&FOLDERID_UserProgramFiles)
            .or_else(|| std::env::var_os("LOCALAPPDATA").map(|base| PathBuf::from(base).join("Programs")))
            .map(|base| base.join("Crystal"))
    }

    fn known(id: &GUID) -> Option<PathBuf> {
        unsafe {
            let path = SHGetKnownFolderPath(id, KF_FLAG_DEFAULT, None).ok()?;
            let text = path.to_string().ok();
            CoTaskMemFree(Some(path.0 as _));
            text.map(PathBuf::from)
        }
    }

    fn link(path: &Path, target: &Path, dir: &Path) -> windows::core::Result<()> {
        unsafe {
            let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
            let shell: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER)?;
            shell.SetPath(&HSTRING::from(target.as_os_str()))?;
            shell.SetWorkingDirectory(&HSTRING::from(dir.as_os_str()))?;
            shell.SetIconLocation(&HSTRING::from(target.as_os_str()), 0)?;
            shell.SetDescription(&HSTRING::from("Crystal"))?;
            let file: IPersistFile = shell.cast()?;
            file.Save(&HSTRING::from(path.as_os_str()), true)
        }
    }

    fn register(dir: &Path) {
        unsafe {
            let mut key = HKEY::default();
            if RegCreateKeyExW(
                HKEY_CURRENT_USER,
                &HSTRING::from(KEY),
                None,
                PCWSTR::null(),
                REG_OPTION_NON_VOLATILE,
                KEY_WRITE,
                None,
                &mut key,
                None,
            ) != ERROR_SUCCESS
            {
                return;
            }
            let exe = dir.join("crystal.exe");
            let remover = dir.join("uninstall.exe");
            text(key, "DisplayName", "Crystal");
            text(key, "DisplayVersion", VERSION);
            text(key, "Publisher", "CrystalDiscord");
            text(key, "DisplayIcon", &exe.display().to_string());
            text(key, "InstallLocation", &dir.display().to_string());
            text(key, "UninstallString", &format!("\"{}\" --uninstall", remover.display()));
            text(key, "URLInfoAbout", SITE);
            number(key, "NoModify", 1);
            number(key, "NoRepair", 1);
            number(key, "EstimatedSize", ((EXE.len() * 2 + LOADER.len()) / 1024) as u32);
            let _ = RegCloseKey(key);
        }
    }

    fn text(key: HKEY, name: &str, value: &str) {
        let wide: Vec<u16> = value.encode_utf16().chain(Some(0)).collect();
        let bytes: Vec<u8> = wide.iter().flat_map(|unit| unit.to_le_bytes()).collect();
        unsafe {
            let _ = RegSetValueExW(key, &HSTRING::from(name), None, REG_SZ, Some(&bytes));
        }
    }

    fn number(key: HKEY, name: &str, value: u32) {
        unsafe {
            let _ = RegSetValueExW(key, &HSTRING::from(name), None, REG_DWORD, Some(&value.to_le_bytes()));
        }
    }

    fn runtime() -> bool {
        [
            (HKEY_LOCAL_MACHINE, format!(r"SOFTWARE\WOW6432Node\{RUNTIME}")),
            (HKEY_LOCAL_MACHINE, format!(r"SOFTWARE\{RUNTIME}")),
            (HKEY_CURRENT_USER, format!(r"Software\{RUNTIME}")),
        ]
        .iter()
        .any(|(root, path)| present(*root, path))
    }

    fn present(root: HKEY, path: &str) -> bool {
        unsafe {
            let mut key = HKEY::default();
            if RegOpenKeyExW(root, &HSTRING::from(path), None, KEY_READ, &mut key) != ERROR_SUCCESS {
                return false;
            }
            let mut buffer = [0u16; 64];
            let mut size = (buffer.len() * 2) as u32;
            let result = RegQueryValueExW(
                key,
                &HSTRING::from("pv"),
                None,
                None,
                Some(buffer.as_mut_ptr() as *mut u8),
                Some(&mut size),
            );
            let _ = RegCloseKey(key);
            if result != ERROR_SUCCESS {
                return false;
            }
            let units = (size as usize / 2).min(buffer.len());
            let version = String::from_utf16_lossy(&buffer[..units]);
            let version = version.trim_end_matches('\0');
            !version.is_empty() && version != "0.0.0.0"
        }
    }

    fn open(url: &str) {
        unsafe {
            ShellExecuteW(None, &HSTRING::from("open"), &HSTRING::from(url), PCWSTR::null(), PCWSTR::null(), SW_SHOWNORMAL);
        }
    }

    fn ask(text: &str, style: MESSAGEBOX_STYLE) -> MESSAGEBOX_RESULT {
        unsafe { MessageBoxW(None, &HSTRING::from(text), &HSTRING::from("Crystal"), style | MB_SETFOREGROUND) }
    }

    fn say(ru: &'static str, en: &'static str) -> &'static str {
        let primary = unsafe { GetUserDefaultUILanguage() } & 0x3ff;
        if primary == 0x19 || primary == 0x22 || primary == 0x23 { ru } else { en }
    }
}
