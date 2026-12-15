use crate::address;
use crate::store::{Bookmark, Visit, now};
use rusqlite::{Connection, OpenFlags};
use serde::Serialize;
use serde_json::Value;
use std::fs;
use std::path::{Path, PathBuf};

const PER_BROWSER: usize = 3000;

#[derive(Clone, Copy, PartialEq)]
enum Engine {
    Chromium,
    Firefox,
}

struct Family {
    id: &'static str,
    name: &'static str,
    engine: Engine,
    local: bool,
    parts: &'static [&'static str],
}

const FAMILIES: [Family; 9] = [
    Family { id: "chrome", name: "Google Chrome", engine: Engine::Chromium, local: true, parts: &["Google", "Chrome", "User Data"] },
    Family { id: "edge", name: "Microsoft Edge", engine: Engine::Chromium, local: true, parts: &["Microsoft", "Edge", "User Data"] },
    Family { id: "brave", name: "Brave", engine: Engine::Chromium, local: true, parts: &["BraveSoftware", "Brave-Browser", "User Data"] },
    Family { id: "yandex", name: "Yandex", engine: Engine::Chromium, local: true, parts: &["Yandex", "YandexBrowser", "User Data"] },
    Family { id: "vivaldi", name: "Vivaldi", engine: Engine::Chromium, local: true, parts: &["Vivaldi", "User Data"] },
    Family { id: "chromium", name: "Chromium", engine: Engine::Chromium, local: true, parts: &["Chromium", "User Data"] },
    Family { id: "opera", name: "Opera", engine: Engine::Chromium, local: false, parts: &["Opera Software", "Opera Stable"] },
    Family { id: "operagx", name: "Opera GX", engine: Engine::Chromium, local: false, parts: &["Opera Software", "Opera GX Stable"] },
    Family { id: "firefox", name: "Firefox", engine: Engine::Firefox, local: false, parts: &["Mozilla", "Firefox"] },
];

#[derive(Serialize, Debug)]
pub struct Source {
    pub id: String,
    pub name: String,
    pub bookmarks: usize,
    pub history: usize,
}

#[derive(Default, Debug)]
pub struct Imported {
    pub bookmarks: Vec<Bookmark>,
    pub history: Vec<Visit>,
}

fn root(family: &Family) -> Option<PathBuf> {
    if let Some(over) = std::env::var_os("CRYSTAL_BROWSERS") {
        let path = PathBuf::from(over).join(family.id);
        return path.is_dir().then_some(path);
    }
    let base = std::env::var_os(if family.local { "LOCALAPPDATA" } else { "APPDATA" })?;
    let mut path = PathBuf::from(base);
    for part in family.parts {
        path.push(part);
    }
    path.is_dir().then_some(path)
}

fn chromium_profiles(root: &Path) -> Vec<PathBuf> {
    let direct = root.join("Default");
    if direct.join("History").is_file() || direct.join("Bookmarks").is_file() {
        return vec![direct];
    }
    if root.join("History").is_file() || root.join("Bookmarks").is_file() {
        return vec![root.to_path_buf()];
    }
    fs::read_dir(root)
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.join("History").is_file() || p.join("Bookmarks").is_file())
        .collect()
}

fn firefox_profiles(root: &Path) -> Vec<PathBuf> {
    let profiles = root.join("Profiles");
    let dir = if profiles.is_dir() { profiles } else { root.to_path_buf() };
    fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.join("places.sqlite").is_file())
        .collect()
}

fn profiles(family: &Family, root: &Path) -> Vec<PathBuf> {
    match family.engine {
        Engine::Chromium => chromium_profiles(root),
        Engine::Firefox => firefox_profiles(root),
    }
}

fn open(db: &Path) -> Option<Connection> {
    let temp = std::env::temp_dir().join(format!("crystal-import-{}.db", now_nanos()));
    fs::copy(db, &temp).ok()?;
    for extra in ["-wal", "-shm"] {
        let name = format!("{}{extra}", db.file_name()?.to_string_lossy());
        let _ = fs::copy(db.with_file_name(&name), temp.with_file_name(format!("{}{extra}", temp.file_name()?.to_string_lossy())));
    }
    let flags = OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX;
    Connection::open_with_flags(&temp, flags).ok()
}

fn now_nanos() -> u128 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_nanos())
}

fn walk(node: &Value, into: &mut Vec<Bookmark>) {
    match node.get("type").and_then(Value::as_str) {
        Some("url") => {
            if let Some(url) = node.get("url").and_then(Value::as_str).filter(|u| address::is_web(u)) {
                let title = node.get("name").and_then(Value::as_str).unwrap_or(url);
                into.push(Bookmark { url: url.into(), title: title.into() });
            }
        }
        Some("folder") => {
            for child in node.get("children").and_then(Value::as_array).into_iter().flatten() {
                walk(child, into);
            }
        }
        _ => {}
    }
}

fn chromium_bookmarks(profile: &Path) -> Vec<Bookmark> {
    let Ok(bytes) = fs::read(profile.join("Bookmarks")) else {
        return Vec::new();
    };
    let Ok(json) = serde_json::from_slice::<Value>(&bytes) else {
        return Vec::new();
    };
    let mut found = Vec::new();
    for root in ["bookmark_bar", "other", "synced"] {
        if let Some(node) = json.pointer(&format!("/roots/{root}")) {
            walk(node, &mut found);
        }
    }
    found
}

fn rows<T>(conn: &Connection, sql: &str, map: impl Fn(&rusqlite::Row) -> rusqlite::Result<T>) -> Vec<T> {
    let Ok(mut stmt) = conn.prepare(sql) else {
        return Vec::new();
    };
    let Ok(iter) = stmt.query_map([PER_BROWSER as i64], |row| map(row)) else {
        return Vec::new();
    };
    iter.flatten().collect()
}

fn chromium_history(profile: &Path) -> Vec<Visit> {
    let Some(conn) = open(&profile.join("History")) else {
        return Vec::new();
    };
    rows(
        &conn,
        "SELECT url, title, visit_count, last_visit_time FROM urls WHERE last_visit_time > 0 ORDER BY last_visit_time DESC LIMIT ?",
        |row| {
            let micros: i64 = row.get(3)?;
            Ok(Visit {
                url: row.get(0)?,
                title: row.get::<_, Option<String>>(1)?.unwrap_or_default(),
                count: row.get::<_, i64>(2)?.max(1) as u32,
                time: (micros / 1_000_000 - 11_644_473_600).clamp(0, now() as i64) as u64,
            })
        },
    )
}

fn firefox_bookmarks(profile: &Path) -> Vec<Bookmark> {
    let Some(conn) = open(&profile.join("places.sqlite")) else {
        return Vec::new();
    };
    rows(
        &conn,
        "SELECT p.url, b.title FROM moz_bookmarks b JOIN moz_places p ON b.fk = p.id WHERE b.type = 1 AND p.url LIKE 'http%' LIMIT ?",
        |row| {
            let url: String = row.get(0)?;
            Ok(Bookmark {
                title: row.get::<_, Option<String>>(1)?.filter(|t| !t.is_empty()).unwrap_or_else(|| url.clone()),
                url,
            })
        },
    )
}

fn firefox_history(profile: &Path) -> Vec<Visit> {
    let Some(conn) = open(&profile.join("places.sqlite")) else {
        return Vec::new();
    };
    rows(
        &conn,
        "SELECT url, title, visit_count, last_visit_date FROM moz_places WHERE last_visit_date IS NOT NULL AND url LIKE 'http%' ORDER BY last_visit_date DESC LIMIT ?",
        |row| {
            let micros: i64 = row.get(3)?;
            Ok(Visit {
                url: row.get(0)?,
                title: row.get::<_, Option<String>>(1)?.unwrap_or_default(),
                count: row.get::<_, i64>(2)?.max(1) as u32,
                time: (micros / 1_000_000).clamp(0, now() as i64) as u64,
            })
        },
    )
}

fn gather(family: &Family, want_bookmarks: bool, want_history: bool) -> Imported {
    let Some(root) = root(family) else {
        return Imported::default();
    };
    let mut out = Imported::default();
    for profile in profiles(family, &root) {
        if want_bookmarks {
            out.bookmarks.extend(match family.engine {
                Engine::Chromium => chromium_bookmarks(&profile),
                Engine::Firefox => firefox_bookmarks(&profile),
            });
        }
        if want_history {
            out.history.extend(match family.engine {
                Engine::Chromium => chromium_history(&profile),
                Engine::Firefox => firefox_history(&profile),
            });
        }
    }
    out
}

pub fn detect() -> Vec<Source> {
    FAMILIES
        .iter()
        .filter_map(|family| {
            let found = gather(family, true, true);
            (!found.bookmarks.is_empty() || !found.history.is_empty()).then(|| Source {
                id: family.id.into(),
                name: family.name.into(),
                bookmarks: dedup_bookmarks(found.bookmarks).len(),
                history: found.history.len(),
            })
        })
        .collect()
}

pub fn run(id: &str, want_bookmarks: bool, want_history: bool) -> Imported {
    let Some(family) = FAMILIES.iter().find(|f| f.id == id) else {
        return Imported::default();
    };
    let mut out = gather(family, want_bookmarks, want_history);
    out.bookmarks = dedup_bookmarks(std::mem::take(&mut out.bookmarks));
    out
}

fn dedup_bookmarks(list: Vec<Bookmark>) -> Vec<Bookmark> {
    let mut seen = std::collections::HashSet::new();
    list.into_iter().filter(|b| seen.insert(b.url.clone())).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn chromium_fixture(dir: &Path) {
        let profile = dir.join("chrome").join("Default");
        fs::create_dir_all(&profile).unwrap();
        let conn = Connection::open(profile.join("History")).unwrap();
        conn.execute_batch(
            "CREATE TABLE urls(url TEXT, title TEXT, visit_count INT, last_visit_time INT);
             INSERT INTO urls VALUES('https://a.com/','A',5,13350000000000000);
             INSERT INTO urls VALUES('https://b.com/','B',2,13350000000001000);
             INSERT INTO urls VALUES('bad',' ',1,0);",
        )
        .unwrap();
        let json = r#"{"roots":{"bookmark_bar":{"type":"folder","children":[
            {"type":"url","name":"Site A","url":"https://a.com/"},
            {"type":"folder","name":"F","children":[{"type":"url","name":"C","url":"https://c.com/"}]},
            {"type":"url","name":"dup","url":"https://a.com/"}]},
            "other":{"type":"folder","children":[]}}}"#;
        fs::write(profile.join("Bookmarks"), json).unwrap();
    }

    #[test]
    fn reads_chromium_bookmarks_and_history() {
        let dir = std::env::temp_dir().join(format!("crystal-chrome-{}", now_nanos()));
        chromium_fixture(&dir);
        unsafe { std::env::set_var("CRYSTAL_BROWSERS", &dir) };
        let marks = run("chrome", true, false);
        let names: Vec<_> = marks.bookmarks.iter().map(|b| b.url.as_str()).collect();
        assert_eq!(names, ["https://a.com/", "https://c.com/"]);
        let hist = run("chrome", false, true);
        assert_eq!(hist.history.len(), 2);
        assert_eq!(hist.history[0].url, "https://b.com/");
        assert_eq!(hist.history[0].time, 1705526400);
        unsafe { std::env::remove_var("CRYSTAL_BROWSERS") };
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn missing_browser_is_empty() {
        unsafe { std::env::set_var("CRYSTAL_BROWSERS", "/no/such/place") };
        assert!(run("firefox", true, true).bookmarks.is_empty());
        assert!(detect().is_empty());
        unsafe { std::env::remove_var("CRYSTAL_BROWSERS") };
    }
}
