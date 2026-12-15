use crate::address;
use crate::tabs::Saved;
use serde::{Deserialize, Serialize, de::DeserializeOwned};
use std::collections::BTreeSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

const HISTORY_LIMIT: usize = 5000;

#[derive(Clone, Serialize, Deserialize, PartialEq, Debug)]
#[serde(default, rename_all = "camelCase")]
pub struct Settings {
    pub engine: String,
    pub custom_engine: String,
    pub ai: String,
    pub theme: String,
    pub sleep: u64,
    pub shield: bool,
    pub restore: bool,
    pub allowed: BTreeSet<String>,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            engine: "duckduckgo".into(),
            custom_engine: String::new(),
            ai: "google".into(),
            theme: "system".into(),
            sleep: 5,
            shield: true,
            restore: true,
            allowed: BTreeSet::new(),
        }
    }
}

#[derive(Clone, Serialize, Deserialize, Default)]
pub struct Session {
    pub tabs: Vec<Saved>,
    pub active: usize,
}

#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct Visit {
    pub url: String,
    pub title: String,
    pub time: u64,
    pub count: u32,
}

#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct Bookmark {
    pub url: String,
    pub title: String,
}

#[derive(Serialize)]
pub struct Suggestion {
    pub url: String,
    pub title: String,
    pub bookmark: bool,
}

pub fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_secs())
}

pub struct Disk {
    pub dir: PathBuf,
}

impl Disk {
    pub fn load<T: DeserializeOwned + Default>(&self, name: &str) -> T {
        let path = self.dir.join(name);
        let Ok(text) = fs::read(&path) else {
            return T::default();
        };
        serde_json::from_slice(&text).unwrap_or_else(|_| {
            let _ = fs::rename(&path, path.with_extension("broken"));
            T::default()
        })
    }

    pub fn save<T: Serialize>(&self, name: &str, value: &T) {
        if let Ok(text) = serde_json::to_vec(value) {
            let _ = replace(&self.dir.join(name), &text);
        }
    }
}

pub fn replace(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let part = path.with_extension("part");
    fs::write(&part, bytes)?;
    fs::rename(&part, path)
}

#[derive(Default)]
pub struct Library {
    pub history: Vec<Visit>,
    pub bookmarks: Vec<Bookmark>,
}

impl Library {
    pub fn visit(&mut self, url: &str, title: &str, time: u64) {
        if !address::is_web(url) {
            return;
        }
        let mut entry = match self.history.iter().position(|v| v.url == url) {
            Some(at) => self.history.remove(at),
            None => Visit {
                url: url.into(),
                title: String::new(),
                time,
                count: 0,
            },
        };
        entry.time = time;
        entry.count += 1;
        if !title.is_empty() {
            entry.title = title.into();
        }
        self.history.push(entry);
        if self.history.len() > HISTORY_LIMIT {
            let extra = self.history.len() - HISTORY_LIMIT;
            self.history.drain(..extra);
        }
    }

    pub fn retitle(&mut self, url: &str, title: &str) {
        if let Some(entry) = self.history.iter_mut().rev().take(50).find(|v| v.url == url) {
            entry.title = title.into();
        }
    }

    pub fn bookmarked(&self, url: &str) -> bool {
        self.bookmarks.iter().any(|b| b.url == url)
    }

    pub fn toggle_bookmark(&mut self, url: &str, title: &str) {
        if self.bookmarked(url) {
            self.bookmarks.retain(|b| b.url != url);
        } else if !address::is_internal(url) {
            self.bookmarks.push(Bookmark {
                url: url.into(),
                title: if title.is_empty() { url.into() } else { title.into() },
            });
        }
    }

    pub fn suggest(&self, text: &str, limit: usize) -> Vec<Suggestion> {
        let words: Vec<String> = text.to_lowercase().split_whitespace().map(Into::into).collect();
        if words.is_empty() {
            return Vec::new();
        }
        let matches = |url: &str, title: &str| {
            let hay = format!("{} {}", url, title).to_lowercase();
            words.iter().all(|w| hay.contains(w.as_str()))
        };
        let starts = |url: &str| address::host(url).starts_with(words[0].as_str());
        let newest = now();
        let mut found: Vec<(f64, Suggestion)> = Vec::new();
        for mark in self.bookmarks.iter().filter(|b| matches(&b.url, &b.title)) {
            let score = 20.0 + if starts(&mark.url) { 50.0 } else { 0.0 };
            found.push((
                score,
                Suggestion { url: mark.url.clone(), title: mark.title.clone(), bookmark: true },
            ));
        }
        for visit in self.history.iter().filter(|v| matches(&v.url, &v.title)) {
            if self.bookmarked(&visit.url) {
                continue;
            }
            let days = newest.saturating_sub(visit.time) as f64 / 86400.0;
            let score = (visit.count as f64).min(30.0) / (1.0 + days / 7.0)
                + if starts(&visit.url) { 50.0 } else { 0.0 };
            found.push((
                score,
                Suggestion { url: visit.url.clone(), title: visit.title.clone(), bookmark: false },
            ));
        }
        found.sort_by(|a, b| b.0.total_cmp(&a.0));
        found.into_iter().take(limit).map(|f| f.1).collect()
    }

    pub fn top(&self, limit: usize) -> Vec<Visit> {
        let mut sites: std::collections::HashMap<String, (u32, &Visit)> = Default::default();
        for visit in &self.history {
            let slot = sites.entry(address::host(&visit.url)).or_insert((0, visit));
            slot.0 += visit.count;
            if visit.url.len() < slot.1.url.len() {
                slot.1 = visit;
            }
        }
        let mut sites: Vec<_> = sites.into_iter().filter(|s| !s.0.is_empty()).collect();
        sites.sort_by(|a, b| b.1.0.cmp(&a.1.0).then(a.0.cmp(&b.0)));
        sites
            .into_iter()
            .take(limit)
            .map(|(host, (count, visit))| Visit {
                url: visit.url.clone(),
                title: host,
                time: visit.time,
                count,
            })
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn history_merges_repeats_and_skips_internal() {
        let mut lib = Library::default();
        lib.visit("https://a.com/", "A", 1);
        lib.visit("https://b.com/", "B", 2);
        lib.visit("https://a.com/", "", 3);
        lib.visit("crystal:settings", "x", 4);
        assert_eq!(lib.history.len(), 2);
        assert_eq!((lib.history[1].count, lib.history[1].title.as_str()), (2, "A"));
    }

    #[test]
    fn history_is_capped() {
        let mut lib = Library::default();
        for i in 0..HISTORY_LIMIT + 10 {
            lib.visit(&format!("https://a.com/{i}"), "", i as u64);
        }
        assert_eq!(lib.history.len(), HISTORY_LIMIT);
    }

    #[test]
    fn suggestions_prefer_host_start_and_do_not_repeat() {
        let mut lib = Library::default();
        lib.visit("https://news.com/github", "n", now());
        lib.visit("https://github.com/", "GitHub", now());
        lib.toggle_bookmark("https://github.com/", "GitHub");
        let found = lib.suggest("GIT", 5);
        assert_eq!(found.len(), 2);
        assert_eq!(found[0].url, "https://github.com/");
        assert!(found[0].bookmark);
        assert!(lib.suggest("  ", 5).is_empty());
    }

    #[test]
    fn broken_file_gives_defaults_and_is_kept() {
        let dir = std::env::temp_dir().join(format!("crystal-test-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("settings.json"), "{oops").unwrap();
        let disk = Disk { dir: dir.clone() };
        assert_eq!(disk.load::<Settings>("settings.json"), Settings::default());
        assert!(dir.join("settings.broken").exists());
        fs::write(dir.join("settings.json"), r#"{"sleep":15}"#).unwrap();
        let loaded: Settings = disk.load("settings.json");
        assert_eq!((loaded.sleep, loaded.engine.as_str()), (15, "duckduckgo"));
        disk.save("settings.json", &loaded);
        assert_eq!(disk.load::<Settings>("settings.json"), loaded);
        fs::remove_dir_all(dir).unwrap();
    }
}
