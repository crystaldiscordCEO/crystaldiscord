#[cfg(not(windows))]
use std::path::Path;
use std::path::PathBuf;

#[cfg(windows)]
pub use crate::win::{fetch, low_memory, reveal, single};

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
