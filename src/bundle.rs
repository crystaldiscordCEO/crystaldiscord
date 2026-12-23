use crate::store::{Disk, Settings};
use crate::system;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::fs;
use std::path::{Path, PathBuf};

pub const ID: &str = "nmaofjcghjjdkblkohopjoeffnblkjcl";
const PACK: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/crystal-shield.zip"));
const SUM: &str = env!("CRYSTAL_SHIELD_SUM");
const FILE: &str = "shield.json";

#[derive(Serialize, Deserialize, Clone, Default, Debug, PartialEq)]
#[serde(default)]
pub struct Pact {
    pub sum: String,
    pub key: String,
    pub told: String,
}

impl Pact {
    pub fn load(disk: &Disk) -> Self {
        let mut pact: Self = disk.load(FILE);
        if pact.key.len() != 33 {
            pact.key = secret();
            pact.told.clear();
        }
        pact
    }

    pub fn save(&self, disk: &Disk) {
        disk.save(FILE, self);
    }

    pub fn settled(&self) -> bool {
        self.sum == SUM
    }

    pub fn settle(&mut self) {
        self.sum = SUM.into();
    }
}

fn secret() -> String {
    let mut bytes = [0u8; 16];
    let _ = getrandom::getrandom(&mut bytes);
    std::iter::once("c".to_string()).chain(bytes.iter().map(|b| format!("{b:02x}"))).collect()
}

pub fn address(page: &str) -> String {
    format!("chrome-extension://{ID}/ui/{page}")
}

pub fn unpack(dir: &Path) -> Option<PathBuf> {
    install(PACK, SUM, &dir.join("shield"))
}

fn install(pack: &[u8], sum: &str, home: &Path) -> Option<PathBuf> {
    if pack.is_empty() {
        return None;
    }
    let folder = home.join("crystal-shield");
    let mark = home.join("version.txt");
    let whole = || folder.join("manifest.json").is_file();
    if whole() && fs::read_to_string(&mark).is_ok_and(|text| text == sum) {
        return Some(folder);
    }
    let _ = fs::remove_dir_all(home);
    fs::create_dir_all(home).ok()?;
    let zip = home.join("pack.zip");
    fs::write(&zip, pack).ok()?;
    let unpacked = system::unzip(&zip, home);
    let _ = fs::remove_file(&zip);
    if !unpacked || !whole() {
        return None;
    }
    fs::write(mark, sum).ok()?;
    Some(folder)
}

pub fn rules(folder: &Path) -> u64 {
    let info: Value = fs::read(folder.join("data/info.json")).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
    ["ads", "privacy", "regional", "malware"].iter().filter_map(|id| info["lists"][id]["filters"].as_u64()).sum()
}

pub fn wishes(settings: &Settings, key: &str) -> Value {
    json!({
        "on": settings.shield,
        "off": settings.allowed,
        "lists": { "cookies": settings.cookie_banners },
        "crystal": key,
    })
}

pub fn is_ours(folder: &Path) -> bool {
    let manifest: Value = fs::read(folder.join("manifest.json")).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
    manifest["name"] == "Crystal Shield"
}

#[derive(Deserialize, Debug, PartialEq)]
#[serde(untagged)]
pub enum Word {
    Plain(String),
    Verdict { popup: u64, ad: bool },
    Count { count: u32 },
}

#[derive(Deserialize)]
struct Letter {
    #[serde(rename = "crystalShield")]
    word: Word,
}

pub fn word(raw: &str) -> Option<Word> {
    if raw.len() > 400 || !raw.contains("crystalShield") {
        return None;
    }
    serde_json::from_str::<Letter>(raw).ok().map(|letter| letter.word)
}

#[derive(Deserialize, Debug, PartialEq)]
pub struct Reply {
    #[serde(default)]
    pub ready: bool,
    #[serde(default)]
    pub id: u64,
    #[serde(default)]
    pub result: Value,
}

pub fn link(key: &str) -> String {
    include_str!("../assets/shield-link.js").replace("KEY", key)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unpacks_once_and_replaces_old_files() {
        let dir = std::env::temp_dir().join(format!("crystal-bundle-{}", std::process::id()));
        let source = dir.join("source/crystal-shield");
        fs::create_dir_all(source.join("data")).unwrap();
        fs::write(source.join("manifest.json"), r#"{"name":"Crystal Shield"}"#).unwrap();
        fs::write(source.join("data/info.json"), r#"{"lists":{"ads":{"filters":5},"privacy":{"filters":7},"cookies":{"filters":100}}}"#).unwrap();
        let zip = dir.join("a.zip");
        assert!(std::process::Command::new("zip").arg("-qr").arg(&zip).arg("crystal-shield").current_dir(dir.join("source")).status().unwrap().success());
        let pack = fs::read(&zip).unwrap();
        let home = dir.join("shield");
        let folder = install(&pack, "one", &home).unwrap();
        assert!(is_ours(&folder));
        assert_eq!(rules(&folder), 12);
        fs::write(folder.join("extra.txt"), "x").unwrap();
        assert_eq!(install(&pack, "one", &home).unwrap(), folder);
        assert!(folder.join("extra.txt").exists());
        assert_eq!(install(&pack, "two", &home).unwrap(), folder);
        assert!(!folder.join("extra.txt").exists() && !home.join("pack.zip").exists());
        assert!(install(b"junk", "three", &home).is_none());
        assert!(install(b"", "four", &home).is_none());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn reads_only_its_own_messages() {
        assert_eq!(word(r#"{"crystalShield":{"count":7}}"#), Some(Word::Count { count: 7 }));
        assert_eq!(word(r#"{"crystalShield":{"popup":3,"ad":true}}"#), Some(Word::Verdict { popup: 3, ad: true }));
        assert_eq!(word(r#"{"crystalShield":"leave"}"#), Some(Word::Plain("leave".into())));
        assert_eq!(word(r#"{"crystalShield":{"count":-1}}"#), None);
        assert_eq!(word(r#"{"other":1}"#), None);
        assert_eq!(word(&format!(r#"{{"crystalShield":"{}"}}"#, "x".repeat(500))), None);
    }

    #[test]
    fn wishes_follow_settings() {
        let mut settings = Settings::default();
        settings.allowed.insert("a.com".into());
        settings.shield = false;
        assert_eq!(wishes(&settings, "k"), json!({ "on": false, "off": ["a.com"], "lists": { "cookies": settings.cookie_banners }, "crystal": "k" }));
    }

    #[test]
    fn secrets_differ_and_fit_an_event_name() {
        let (a, b) = (secret(), secret());
        assert_ne!(a, b);
        assert!(a.len() == 33 && a.starts_with('c') && a.bytes().all(|c| c.is_ascii_alphanumeric()));
        assert!(link(&a).contains(&a) && !link(&a).contains("KEY"));
    }
}
