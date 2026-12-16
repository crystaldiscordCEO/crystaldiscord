use crate::address;
use crate::store::{Bookmark, Visit, now};
use rusqlite::{Connection, OpenFlags};
use serde::Serialize;
use serde_json::Value;
use std::fs;
use std::path::{Path, PathBuf};

pub const PER_BROWSER: usize = 3000;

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
    pub failed: bool,
}

struct Temp(PathBuf);

impl Drop for Temp {
    fn drop(&mut self) {
        for tail in ["", "-wal", "-shm", "-journal"] {
            let mut name = self.0.clone().into_os_string();
            name.push(tail);
            let _ = fs::remove_file(PathBuf::from(name));
        }
    }
}

struct Db {
    conn: Connection,
    _temp: Option<Temp>,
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

fn has_data(dir: &Path) -> bool {
    dir.join("History").is_file() || dir.join("Bookmarks").is_file()
}

fn chromium_profiles(root: &Path) -> Vec<PathBuf> {
    let mut found = Vec::new();
    if has_data(root) {
        found.push(root.to_path_buf());
    }
    let mut dirs: Vec<PathBuf> = fs::read_dir(root)
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| e.path())
        .filter(|p| {
            let name = p.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
            name != "System Profile" && name != "Guest Profile" && has_data(p)
        })
        .collect();
    dirs.sort();
    found.extend(dirs);
    found
}

fn firefox_profiles(root: &Path) -> Vec<PathBuf> {
    let profiles = root.join("Profiles");
    let dir = if profiles.is_dir() { profiles } else { root.to_path_buf() };
    let mut found: Vec<PathBuf> = fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.join("places.sqlite").is_file())
        .collect();
    found.sort();
    found
}

fn profiles(family: &Family, root: &Path) -> Vec<PathBuf> {
    match family.engine {
        Engine::Chromium => chromium_profiles(root),
        Engine::Firefox => firefox_profiles(root),
    }
}

fn readable(conn: &Connection) -> bool {
    conn.query_row("SELECT count(*) FROM sqlite_master", [], |r| r.get::<_, i64>(0)).is_ok()
}

fn direct(db: &Path) -> Option<Db> {
    let absolute = std::path::absolute(db).ok()?;
    let uri = format!("{}?mode=ro&immutable=1", url::Url::from_file_path(absolute).ok()?);
    let flags = OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_URI | OpenFlags::SQLITE_OPEN_NO_MUTEX;
    let conn = Connection::open_with_flags(uri, flags).ok()?;
    readable(&conn).then_some(Db { conn, _temp: None })
}

fn stamp() -> u128 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_nanos())
}

fn copied(db: &Path) -> Option<Db> {
    let temp = Temp(std::env::temp_dir().join(format!("crystal-import-{}-{}.db", std::process::id(), stamp())));
    let mut from = fs::File::open(db).ok()?;
    let mut to = fs::File::create(&temp.0).ok()?;
    std::io::copy(&mut from, &mut to).ok()?;
    drop(to);
    let flags = OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX;
    let conn = Connection::open_with_flags(&temp.0, flags).ok()?;
    readable(&conn).then_some(Db { conn, _temp: Some(temp) })
}

fn connect(db: &Path) -> Option<Db> {
    if !db.is_file() {
        return None;
    }
    direct(db).or_else(|| copied(db))
}

fn walk(node: &Value, into: &mut Vec<Bookmark>) {
    match node.get("type").and_then(Value::as_str) {
        Some("url") => {
            if let Some(url) = node.get("url").and_then(Value::as_str).filter(|u| address::is_web(u)) {
                let title = node.get("name").and_then(Value::as_str).filter(|t| !t.is_empty()).unwrap_or(url);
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

fn rows<T>(db: &Db, sql: &str, map: impl Fn(&rusqlite::Row) -> rusqlite::Result<T>) -> Vec<T> {
    let Ok(mut stmt) = db.conn.prepare(sql) else {
        return Vec::new();
    };
    let Ok(iter) = stmt.query_map([PER_BROWSER as i64], |row| map(row)) else {
        return Vec::new();
    };
    iter.flatten().collect()
}

fn count(db: &Db, sql: &str) -> usize {
    db.conn
        .query_row(sql, [PER_BROWSER as i64], |r| r.get::<_, i64>(0))
        .map_or(0, |n| n.max(0) as usize)
}

const CHROMIUM_HISTORY: &str = "SELECT url, title, visit_count, last_visit_time FROM urls WHERE last_visit_time > 0 AND url LIKE 'http%' ORDER BY last_visit_time DESC LIMIT ?";
const CHROMIUM_COUNT: &str = "SELECT count(*) FROM (SELECT 1 FROM urls WHERE last_visit_time > 0 AND url LIKE 'http%' LIMIT ?)";
const FIREFOX_HISTORY: &str = "SELECT url, title, visit_count, last_visit_date FROM moz_places WHERE last_visit_date IS NOT NULL AND url LIKE 'http%' ORDER BY last_visit_date DESC LIMIT ?";
const FIREFOX_COUNT: &str = "SELECT count(*) FROM (SELECT 1 FROM moz_places WHERE last_visit_date IS NOT NULL AND url LIKE 'http%' LIMIT ?)";
const FIREFOX_BOOKMARKS: &str = "SELECT p.url, b.title FROM moz_bookmarks b JOIN moz_places p ON b.fk = p.id WHERE b.type = 1 AND p.url LIKE 'http%' LIMIT ?";
const FIREFOX_BOOKMARK_COUNT: &str = "SELECT count(*) FROM (SELECT 1 FROM moz_bookmarks b JOIN moz_places p ON b.fk = p.id WHERE b.type = 1 AND p.url LIKE 'http%' LIMIT ?)";

fn visit(row: &rusqlite::Row, seconds: impl Fn(i64) -> i64) -> rusqlite::Result<Visit> {
    let micros: i64 = row.get(3)?;
    Ok(Visit {
        url: row.get(0)?,
        title: row.get::<_, Option<String>>(1)?.unwrap_or_default(),
        count: row.get::<_, i64>(2)?.clamp(1, u32::MAX as i64) as u32,
        time: seconds(micros).clamp(0, now() as i64) as u64,
    })
}

fn chromium_seconds(micros: i64) -> i64 {
    micros / 1_000_000 - 11_644_473_600
}

fn firefox_seconds(micros: i64) -> i64 {
    micros / 1_000_000
}

fn dedup_bookmarks(list: Vec<Bookmark>) -> Vec<Bookmark> {
    let mut seen = std::collections::HashSet::new();
    list.into_iter().filter(|b| seen.insert(b.url.clone())).collect()
}

fn gather(family: &Family, want_bookmarks: bool, want_history: bool) -> Imported {
    let mut out = Imported::default();
    let Some(root) = root(family) else {
        return out;
    };
    for profile in profiles(family, &root) {
        match family.engine {
            Engine::Chromium => {
                if want_bookmarks {
                    out.bookmarks.extend(chromium_bookmarks(&profile));
                }
                if want_history && profile.join("History").is_file() {
                    match connect(&profile.join("History")) {
                        Some(db) => out.history.extend(rows(&db, CHROMIUM_HISTORY, |r| visit(r, chromium_seconds))),
                        None => out.failed = true,
                    }
                }
            }
            Engine::Firefox => match connect(&profile.join("places.sqlite")) {
                Some(db) => {
                    if want_bookmarks {
                        out.bookmarks.extend(rows(&db, FIREFOX_BOOKMARKS, |r| {
                            let url: String = r.get(0)?;
                            let title = r.get::<_, Option<String>>(1)?.filter(|t| !t.is_empty()).unwrap_or_else(|| url.clone());
                            Ok(Bookmark { url, title })
                        }));
                    }
                    if want_history {
                        out.history.extend(rows(&db, FIREFOX_HISTORY, |r| visit(r, firefox_seconds)));
                    }
                }
                None => out.failed = true,
            },
        }
    }
    out.bookmarks = dedup_bookmarks(std::mem::take(&mut out.bookmarks));
    out.history.sort_by(|a, b| b.time.cmp(&a.time));
    let mut seen = std::collections::HashSet::new();
    out.history.retain(|v| seen.insert(v.url.clone()));
    out.history.truncate(PER_BROWSER);
    out
}

fn measure(family: &Family) -> Option<Source> {
    let root = root(family)?;
    let mut bookmarks = Vec::new();
    let mut history = 0usize;
    for profile in profiles(family, &root) {
        match family.engine {
            Engine::Chromium => {
                bookmarks.extend(chromium_bookmarks(&profile));
                if let Some(db) = connect(&profile.join("History")) {
                    history += count(&db, CHROMIUM_COUNT);
                }
            }
            Engine::Firefox => {
                if let Some(db) = connect(&profile.join("places.sqlite")) {
                    history += count(&db, FIREFOX_COUNT);
                    let marks = count(&db, FIREFOX_BOOKMARK_COUNT);
                    bookmarks.extend((0..marks).map(|i| Bookmark { url: format!("#{i}"), title: String::new() }));
                }
            }
        }
    }
    let bookmarks = dedup_bookmarks(bookmarks).len();
    let history = history.min(PER_BROWSER);
    (bookmarks > 0 || history > 0).then(|| Source { id: family.id.into(), name: family.name.into(), bookmarks, history })
}

pub fn detect() -> Vec<Source> {
    FAMILIES.iter().filter_map(measure).collect()
}

pub fn run(id: &str, want_bookmarks: bool, want_history: bool) -> Imported {
    FAMILIES
        .iter()
        .find(|f| f.id == id)
        .map(|family| gather(family, want_bookmarks, want_history))
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex;

    static ENV: Mutex<()> = Mutex::new(());

    fn place(dir: &Path) {
        unsafe { std::env::set_var("CRYSTAL_BROWSERS", dir) };
    }

    fn history(path: &Path, rows: &[(&str, &str, i64, i64)]) {
        let conn = Connection::open(path).unwrap();
        conn.execute_batch("CREATE TABLE urls(url TEXT, title TEXT, visit_count INT, last_visit_time INT);").unwrap();
        for (url, title, count, time) in rows {
            conn.execute("INSERT INTO urls VALUES(?1,?2,?3,?4)", rusqlite::params![url, title, count, time]).unwrap();
        }
    }

    fn fixture() -> PathBuf {
        let dir = std::env::temp_dir().join(format!("crystal импорт {}", stamp()));
        let main = dir.join("chrome").join("Default");
        let extra = dir.join("chrome").join("Profile 1");
        let system = dir.join("chrome").join("System Profile");
        for path in [&main, &extra, &system] {
            fs::create_dir_all(path).unwrap();
        }
        let at = |s: i64| 13350000000000000 + s * 1_000_000;
        history(&main.join("History"), &[
            ("https://a.com/", "A", 5, at(1)),
            ("https://b.com/", "B", 2, at(2)),
            ("chrome://settings", "", 1, at(3)),
        ]);
        history(&extra.join("History"), &[("https://b.com/", "B", 9, at(6)), ("https://d.com/", "D", 1, at(4))]);
        history(&system.join("History"), &[("https://hidden.com/", "", 1, at(9))]);
        fs::write(main.join("Bookmarks"), r#"{"roots":{"bookmark_bar":{"type":"folder","children":[
            {"type":"url","name":"Site A","url":"https://a.com/"},
            {"type":"folder","name":"F","children":[{"type":"url","name":"","url":"https://c.com/"}]},
            {"type":"url","name":"dup","url":"https://a.com/"}]},"other":{"type":"folder","children":[]}}}"#).unwrap();
        fs::write(extra.join("Bookmarks"), r#"{"roots":{"other":{"type":"folder","children":[{"type":"url","name":"E","url":"https://e.com/"}]}}}"#).unwrap();
        dir
    }

    #[test]
    fn reads_every_profile_of_a_chromium_browser() {
        let _lock = ENV.lock().unwrap();
        let dir = fixture();
        place(&dir);
        let found = run("chrome", true, true);
        let marks: Vec<_> = found.bookmarks.iter().map(|b| (b.url.as_str(), b.title.as_str())).collect();
        assert_eq!(marks, [("https://a.com/", "Site A"), ("https://c.com/", "https://c.com/"), ("https://e.com/", "E")]);
        let urls: Vec<_> = found.history.iter().map(|v| v.url.as_str()).collect();
        assert_eq!(urls, ["https://b.com/", "https://d.com/", "https://a.com/"]);
        assert_eq!((found.history[0].time, found.history[0].count), (1705526406, 9));
        assert!(!found.failed);
        let sources = detect();
        assert_eq!(sources.len(), 1);
        assert_eq!((sources[0].bookmarks, sources[0].history), (3, 4));
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn unreadable_history_is_reported() {
        let _lock = ENV.lock().unwrap();
        let dir = std::env::temp_dir().join(format!("crystal-broken-{}", stamp()));
        let profile = dir.join("chrome").join("Default");
        fs::create_dir_all(&profile).unwrap();
        fs::write(profile.join("History"), b"this is not a database at all, just text that is long enough").unwrap();
        place(&dir);
        let found = run("chrome", false, true);
        assert!(found.history.is_empty() && found.failed);
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn copy_fallback_cleans_up() {
        let dir = std::env::temp_dir().join(format!("crystal-copy-{}", stamp()));
        fs::create_dir_all(&dir).unwrap();
        let db = dir.join("History");
        history(&db, &[("https://a.com/", "A", 1, 13350000000000000)]);
        let temp = {
            let copy = copied(&db).unwrap();
            assert_eq!(count(&copy, CHROMIUM_COUNT), 1);
            copy._temp.as_ref().unwrap().0.clone()
        };
        assert!(!temp.exists());
        fs::remove_dir_all(dir).ok();
    }

    #[test]
    fn missing_browser_is_empty() {
        let _lock = ENV.lock().unwrap();
        place(Path::new("/no/such/place"));
        assert!(run("firefox", true, true).bookmarks.is_empty());
        assert!(detect().is_empty());
    }
}
