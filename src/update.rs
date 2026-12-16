use crate::system;
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::fs;
use std::path::{Path, PathBuf};

pub const MANIFEST: &str = "https://crystaldiscordceo.github.io/crystaldiscord/crystal/latest.json";
pub const VERSION: &str = env!("CARGO_PKG_VERSION");
const AGENT: &str = concat!("Crystal/", env!("CARGO_PKG_VERSION"));

#[derive(Deserialize, Debug, Clone, PartialEq)]
pub struct Release {
    pub version: String,
    pub setup: String,
    pub sha256: String,
    #[serde(default)]
    pub notes: String,
}

pub fn newer(candidate: &str, current: &str) -> bool {
    parts(candidate) > parts(current)
}

fn parts(version: &str) -> [u64; 3] {
    let mut out = [0; 3];
    for (slot, part) in out.iter_mut().zip(version.trim().trim_start_matches('v').split('.')) {
        *slot = part.split(|c: char| !c.is_ascii_digit()).next().and_then(|d| d.parse().ok()).unwrap_or(0);
    }
    out
}

pub fn read(body: &[u8]) -> Result<Release, String> {
    let release: Release = serde_json::from_slice(body).map_err(|_| "непонятный ответ сервера обновлений".to_string())?;
    let plain = !release.version.is_empty() && release.version.chars().all(|c| c.is_ascii_digit() || c == '.');
    let hash = release.sha256.len() == 64 && release.sha256.chars().all(|c| c.is_ascii_hexdigit());
    if !plain || !hash || !release.setup.starts_with("https://") {
        return Err("сервер обновлений прислал неверные данные".into());
    }
    Ok(release)
}

pub fn check() -> Result<Option<Release>, String> {
    let (status, body) = system::get(MANIFEST, AGENT, 64_000)?;
    if status != 200 {
        return Err(format!("сервер обновлений ответил {status}"));
    }
    let release = read(&body)?;
    Ok(newer(&release.version, VERSION).then_some(release))
}

pub fn digest(bytes: &[u8]) -> String {
    Sha256::digest(bytes).iter().map(|b| format!("{b:02x}")).collect()
}

pub fn fetch(release: &Release, dir: &Path) -> Result<PathBuf, String> {
    let target = dir.join(format!("Crystal-Setup-{}.exe", release.version));
    let want = release.sha256.to_ascii_lowercase();
    if fs::read(&target).is_ok_and(|bytes| digest(&bytes) == want) {
        return Ok(target);
    }
    let (status, body) = system::get(&release.setup, AGENT, 96 << 20)?;
    if status != 200 {
        return Err(format!("файл обновления не скачался: {status}"));
    }
    if digest(&body) != want {
        return Err("файл обновления повреждён".into());
    }
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let part = target.with_extension("part");
    fs::write(&part, &body).map_err(|e| e.to_string())?;
    fs::rename(&part, &target).map_err(|e| e.to_string())?;
    if let Ok(entries) = fs::read_dir(dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path != target {
                let _ = fs::remove_file(path);
            }
        }
    }
    Ok(target)
}

pub fn apply(setup: &Path, launch: bool) -> bool {
    let Ok(exe) = std::env::current_exe() else { return false };
    let Some(dir) = exe.parent() else { return false };
    let mut command = std::process::Command::new(setup);
    command.arg("--update").arg("--after").arg(std::process::id().to_string()).arg("--dir").arg(dir);
    if launch {
        command.arg("--launch");
    }
    command.spawn().is_ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn versions_compare_by_number() {
        assert!(newer("0.6.0", "0.5.0"));
        assert!(newer("0.10.0", "0.9.9"));
        assert!(newer("v1.0", "0.99.99"));
        assert!(!newer("0.5.0", "0.5.0"));
        assert!(!newer("0.5", "0.5.0"));
        assert!(!newer("0.4.9", "0.5.0"));
    }

    #[test]
    fn manifest_is_checked_before_use() {
        let good = format!(r#"{{"version":"0.6.0","setup":"https://example.com/s.exe","sha256":"{}"}}"#, "a".repeat(64));
        assert_eq!(read(good.as_bytes()).unwrap().version, "0.6.0");
        let plain = good.replace("https://", "http://");
        assert!(read(plain.as_bytes()).is_err());
        let sneaky = good.replace("0.6.0", "0.6.0/../../x");
        assert!(read(sneaky.as_bytes()).is_err());
        assert!(read(b"<html>").is_err());
    }

    #[test]
    fn download_is_verified_and_kept() {
        assert_eq!(digest(b"abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
        let dir = std::env::temp_dir().join(format!("crystal-update-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("Crystal-Setup-0.6.0.exe"), b"payload").unwrap();
        let release = Release { version: "0.6.0".into(), setup: "https://127.0.0.1:1/none".into(), sha256: digest(b"payload"), notes: String::new() };
        assert_eq!(fetch(&release, &dir).unwrap(), dir.join("Crystal-Setup-0.6.0.exe"));
        fs::remove_dir_all(&dir).unwrap();
    }
}
