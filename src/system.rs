#[cfg(not(windows))]
use std::path::Path;
use std::path::PathBuf;

#[cfg(windows)]
pub use crate::win::{alive, fetch, get, launch, low_memory, main_running, post_json, reveal, single, wait_for};

pub fn private_dir(dir: &std::path::Path) -> PathBuf {
    let root = dir.join("private");
    if cfg!(windows) {
        if let Ok(entries) = std::fs::read_dir(&root) {
            for entry in entries.flatten() {
                let pid = entry.file_name().to_str().and_then(|n| n.parse::<u32>().ok());
                if pid.is_none_or(|pid| !alive(pid)) {
                    let _ = std::fs::remove_dir_all(entry.path());
                }
            }
        }
    }
    root.join(std::process::id().to_string())
}

pub fn open_incognito(url: Option<&str>) -> bool {
    let Ok(exe) = std::env::current_exe() else { return false };
    let mut command = std::process::Command::new(exe);
    command.arg("--incognito");
    if let Some(url) = url.filter(|u| !u.is_empty()) {
        command.arg(url);
    }
    command.spawn().is_ok()
}

#[cfg(not(windows))]
pub fn alive(_pid: u32) -> bool {
    true
}

#[cfg(not(windows))]
pub fn main_running() -> bool {
    false
}

#[cfg(not(windows))]
pub fn fetch(url: &str, to: &Path) -> bool {
    std::process::Command::new("curl")
        .args(["-sfL", "--max-time", "60", "-o"])
        .arg(to)
        .arg(url)
        .status()
        .is_ok_and(|s| s.success())
}

#[cfg(not(windows))]
pub fn post_json(host: &str, path: &str, agent: &str, headers: &str, body: &str) -> Result<(u16, String), String> {
    let mut command = std::process::Command::new("curl");
    command.args(["-s", "--max-time", "30", "-w", "\n%{http_code}", "-X", "POST", "-A", agent, "--data-binary", body]);
    for header in headers.split("\r\n").filter(|h| !h.is_empty()) {
        command.args(["-H", header]);
    }
    let output = command.arg(format!("https://{host}{path}")).output().map_err(|e| e.to_string())?;
    let text = String::from_utf8_lossy(&output.stdout).into_owned();
    let (body, code) = text.rsplit_once('\n').unwrap_or(("", &text));
    Ok((code.trim().parse().unwrap_or(0), body.to_string()))
}

#[cfg(not(windows))]
pub fn get(url: &str, agent: &str, limit: usize) -> Result<(u16, Vec<u8>), String> {
    let output = std::process::Command::new("curl")
        .args(["-sL", "--max-time", "30", "--max-filesize", &limit.to_string(), "-w", "\n%{http_code}", "-A", agent])
        .arg(url)
        .output()
        .map_err(|e| e.to_string())?;
    let mut body = output.stdout;
    let cut = body.iter().rposition(|&b| b == b'\n').ok_or("пустой ответ")?;
    let code = String::from_utf8_lossy(&body[cut + 1..]).trim().parse().unwrap_or(0);
    body.truncate(cut);
    Ok((code, body))
}

#[cfg(not(windows))]
pub fn wait_for(_pid: u32) {
    std::thread::sleep(std::time::Duration::from_millis(700));
}

#[cfg(not(windows))]
pub fn low_memory() -> bool {
    false
}

#[cfg(not(windows))]
pub fn reveal(path: &Path) {
    if let Some(dir) = path.parent() {
        let _ = std::process::Command::new("xdg-open").arg(dir).spawn();
    }
}

#[cfg(not(windows))]
pub fn launch(path: &Path) {
    let _ = std::process::Command::new("xdg-open").arg(path).spawn();
}

#[cfg(not(windows))]
pub fn single(_dir: &Path, _url: Option<&str>, _wake: impl Fn() + Send + 'static) -> bool {
    true
}

pub fn unzip(file: &std::path::Path, to: &std::path::Path) -> bool {
    #[cfg(windows)]
    let mut command = {
        use std::os::windows::process::CommandExt;
        let root = std::env::var("SystemRoot").unwrap_or_else(|_| "C:\\Windows".into());
        let mut command = std::process::Command::new(format!("{root}\\System32\\tar.exe"));
        command.creation_flags(0x0800_0000).arg("-xf").arg(file).arg("-C").arg(to);
        command
    };
    #[cfg(not(windows))]
    let mut command = {
        let mut command = std::process::Command::new("unzip");
        command.arg("-q").arg(file).arg("-d").arg(to);
        command
    };
    command.status().is_ok_and(|s| s.success())
}

pub fn data_dir() -> PathBuf {
    if let Some(dir) = std::env::var_os("CRYSTAL_DATA") {
        return dir.into();
    }
    let base = if cfg!(windows) { "LOCALAPPDATA" } else { "HOME" };
    let name = if cfg!(windows) { "Crystal" } else { ".crystal" };
    std::env::var_os(base).map_or_else(std::env::temp_dir, PathBuf::from).join(name)
}
