use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Clone, Serialize, Deserialize, Default, Debug)]
pub struct Known {
    pub folder: PathBuf,
    pub page: String,
}

pub type Registry = BTreeMap<String, Known>;

#[derive(Clone, Serialize, Debug)]
pub struct Extension {
    pub id: String,
    pub name: String,
    pub enabled: bool,
    pub page: String,
}

pub fn store_id(link: &str) -> Option<String> {
    link.split(|c: char| !c.is_ascii_alphanumeric())
        .find(|part| part.len() == 32 && part.bytes().all(|b| (b'a'..=b'p').contains(&b)))
        .map(Into::into)
}

pub fn archive(crx: &[u8]) -> Option<&[u8]> {
    if crx.starts_with(b"PK") {
        return Some(crx);
    }
    if crx.get(..4)? != b"Cr24" || crx.get(4..8)? != 3u32.to_le_bytes() {
        return None;
    }
    let header = u32::from_le_bytes(crx.get(8..12)?.try_into().ok()?) as usize;
    crx.get(12usize.checked_add(header)?..).filter(|z| z.starts_with(b"PK"))
}

pub fn page(folder: &Path) -> Option<String> {
    let bytes = fs::read(folder.join("manifest.json")).ok()?;
    let start = if bytes.starts_with(&[0xEF, 0xBB, 0xBF]) { 3 } else { 0 };
    let Ok(manifest) = serde_json::from_slice::<Value>(&bytes[start..]) else {
        return Some(String::new());
    };
    let places = [
        "/action/default_popup",
        "/browser_action/default_popup",
        "/page_action/default_popup",
        "/options_ui/page",
        "/options_page",
    ];
    Some(
        places
            .iter()
            .find_map(|p| manifest.pointer(p).and_then(Value::as_str).filter(|s| !s.is_empty()))
            .unwrap_or_default()
            .trim_start_matches('/')
            .to_string(),
    )
}

pub fn download(link: &str, dir: &Path, version: &str) -> Result<PathBuf, String> {
    let id = store_id(link).ok_or("Это не ссылка на расширение из магазина Chrome")?;
    let url = format!(
        "https://clients2.google.com/service/update2/crx?response=redirect&prodversion={version}&acceptformat=crx3&x=id%3D{id}%26uc"
    );
    let store = dir.join("extensions");
    let folder = store.join(&id);
    let fresh = store.join(format!("{id}.new"));
    let file = store.join(format!("{id}.zip"));
    let fail = |_| "Не получилось записать файлы расширения".to_string();
    let _ = fs::remove_dir_all(&fresh);
    fs::create_dir_all(&fresh).map_err(fail)?;
    if !crate::system::fetch(&url, &file) {
        return Err("Магазин Chrome не отдал расширение".into());
    }
    let crx = fs::read(&file).map_err(fail)?;
    let zip = archive(&crx).ok_or("Скачанный файл не похож на расширение")?;
    fs::write(&file, zip).map_err(fail)?;
    let unpacked = crate::system::unzip(&file, &fresh);
    let _ = fs::remove_file(&file);
    if !unpacked || !fresh.join("manifest.json").is_file() {
        return Err("Не получилось распаковать расширение".into());
    }
    let _ = fs::remove_dir_all(fresh.join("_metadata"));
    let _ = fs::remove_dir_all(&folder);
    fs::rename(&fresh, &folder).map_err(fail)?;
    Ok(folder)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_id_in_links() {
        let id = "ddkjiahejlhfcafbddmgiahcphecmpfh";
        let link = format!("https://chromewebstore.google.com/detail/ublock-origin-lite/{id}?hl=ru");
        assert_eq!(store_id(&link).as_deref(), Some(id));
        assert_eq!(store_id(id).as_deref(), Some(id));
        assert_eq!(store_id("https://example.com/"), None);
    }

    #[test]
    fn cuts_the_crx_header() {
        let mut crx = b"Cr24".to_vec();
        crx.extend(3u32.to_le_bytes());
        crx.extend(5u32.to_le_bytes());
        crx.extend(b"12345PK\x03\x04");
        assert_eq!(archive(&crx), Some(&b"PK\x03\x04"[..]));
        crx[8] = 255;
        assert_eq!(archive(&crx), None);
        assert_eq!(archive(b"Cr24"), None);
        assert_eq!(archive(b"<html>"), None);
    }

    #[test]
    fn reads_popup_page() {
        let dir = std::env::temp_dir().join(format!("crystal-ext-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        assert_eq!(page(&dir), None);
        let text = r#"{"action":{"default_popup":"/ui/popup.html"},"options_page":"o.html"}"#;
        fs::write(dir.join("manifest.json"), text).unwrap();
        assert_eq!(page(&dir).as_deref(), Some("ui/popup.html"));
        fs::remove_dir_all(dir).unwrap();
    }
}
