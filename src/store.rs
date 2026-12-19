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
    pub onboarded: bool,
    pub accent: String,
    pub oled: bool,
    pub radius: u8,
    pub spacing: u8,
    pub panel: String,
    pub nav: bool,
    pub ai_button: bool,
    pub marks_bar: bool,
    pub ai_width: u32,
    pub hue: u16,
    pub sat: u8,
    pub backdrop: String,
    pub backdrop_color: String,
    pub backdrop_color2: String,
    pub wallpaper_type: String,
    pub wallpaper_rev: u32,
    pub depth: u8,
    pub tab_color: String,
    pub field_color: String,
    pub text_color: String,
    pub sites_theme: String,
    pub force_dark: bool,
    pub font: String,
    pub font_size: f32,
    pub css: String,
    pub motion: bool,
    pub wall_dim: u8,
    pub wall_home: bool,
    pub suggest: bool,
    pub cookie_banners: bool,
    pub zoom: u32,
    pub quiet_prompts: bool,
    pub no_autoplay: bool,
    pub lite: bool,
    pub updates: bool,
    pub tab_style: String,
    pub allowed: BTreeSet<String>,
    pub tiles: Vec<Bookmark>,
    pub hidden: BTreeSet<String>,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            engine: "duckduckgo".into(),
            custom_engine: String::new(),
            ai: "google".into(),
            theme: "dark".into(),
            sleep: 5,
            shield: true,
            restore: true,
            onboarded: false,
            accent: String::new(),
            oled: false,
            radius: 10,
            spacing: 6,
            panel: "top".into(),
            nav: true,
            ai_button: true,
            marks_bar: true,
            ai_width: 400,
            hue: 215,
            sat: 10,
            backdrop: "theme".into(),
            backdrop_color: "#1c2533".into(),
            backdrop_color2: "#3b2a5c".into(),
            wallpaper_type: String::new(),
            wallpaper_rev: 0,
            depth: 3,
            tab_color: String::new(),
            field_color: String::new(),
            text_color: String::new(),
            sites_theme: "auto".into(),
            force_dark: false,
            font: "system".into(),
            font_size: 13.0,
            css: String::new(),
            motion: true,
            wall_dim: 30,
            wall_home: true,
            suggest: true,
            cookie_banners: false,
            zoom: 100,
            quiet_prompts: true,
            no_autoplay: false,
            lite: false,
            updates: true,
            tab_style: "compact".into(),
            allowed: BTreeSet::new(),
            tiles: Vec::new(),
            hidden: BTreeSet::new(),
        }
    }
}

pub const FONTS: [(&str, &str); 6] = [
    ("system", "Системный"),
    ("segoe", "Segoe UI"),
    ("bahnschrift", "Bahnschrift"),
    ("georgia", "Georgia"),
    ("trebuchet", "Trebuchet MS"),
    ("consolas", "Consolas"),
];

fn hex(color: &str) -> bool {
    let digits = color.strip_prefix('#').unwrap_or("");
    matches!(digits.len(), 3 | 6) && digits.chars().all(|c| c.is_ascii_hexdigit())
}

fn pick(value: &mut String, old: &str, allowed: &[&str]) {
    if !allowed.contains(&value.as_str()) {
        *value = if allowed.contains(&old) { old.to_string() } else { allowed[0].to_string() };
    }
}

impl Settings {
    pub fn sanitize(&mut self, old: &Settings) {
        self.zoom = self.zoom.clamp(50, 200);
        for (value, before) in [
            (&mut self.accent, &old.accent),
            (&mut self.backdrop_color, &old.backdrop_color),
            (&mut self.backdrop_color2, &old.backdrop_color2),
            (&mut self.tab_color, &old.tab_color),
            (&mut self.field_color, &old.field_color),
            (&mut self.text_color, &old.text_color),
        ] {
            if !value.is_empty() && !hex(value) {
                *value = before.clone();
            }
        }
        pick(&mut self.theme, &old.theme, &["dark", "light", "system"]);
        pick(&mut self.panel, &old.panel, &["top", "bottom"]);
        pick(&mut self.backdrop, &old.backdrop, &["theme", "color", "gradient", "image"]);
        pick(&mut self.sites_theme, &old.sites_theme, &["auto", "dark", "light"]);
        pick(&mut self.tab_style, &old.tab_style, &["compact", "full"]);
        self.wall_dim = self.wall_dim.min(85);
        let fonts: Vec<&str> = FONTS.iter().map(|f| f.0).collect();
        pick(&mut self.font, &old.font, &fonts);
        self.wallpaper_type = old.wallpaper_type.clone();
        self.wallpaper_rev = old.wallpaper_rev;
        if self.backdrop == "image" && self.wallpaper_type.is_empty() {
            self.backdrop = "theme".into();
        }
        self.radius = self.radius.min(24);
        self.spacing = self.spacing.min(24);
        self.depth = self.depth.min(10);
        self.hue = self.hue.min(360);
        self.sat = self.sat.min(60);
        self.sleep = self.sleep.min(1440);
        self.ai_width = self.ai_width.clamp(280, 900);
        self.font_size = if self.font_size.is_finite() { self.font_size.clamp(11.0, 17.0) } else { 13.0 };
        if self.css.chars().count() > 20_000 {
            self.css = self.css.chars().take(20_000).collect();
        }
    }

    pub fn reset_look(&mut self) {
        let fresh = Settings::default();
        self.theme = fresh.theme;
        self.accent = fresh.accent;
        self.oled = fresh.oled;
        self.radius = fresh.radius;
        self.spacing = fresh.spacing;
        self.panel = fresh.panel;
        self.nav = fresh.nav;
        self.ai_button = fresh.ai_button;
        self.marks_bar = fresh.marks_bar;
        self.hue = fresh.hue;
        self.sat = fresh.sat;
        self.backdrop = fresh.backdrop;
        self.backdrop_color = fresh.backdrop_color;
        self.backdrop_color2 = fresh.backdrop_color2;
        self.wallpaper_type = fresh.wallpaper_type;
        self.depth = fresh.depth;
        self.tab_color = fresh.tab_color;
        self.field_color = fresh.field_color;
        self.text_color = fresh.text_color;
        self.sites_theme = fresh.sites_theme;
        self.force_dark = fresh.force_dark;
        self.font = fresh.font;
        self.font_size = fresh.font_size;
        self.css = fresh.css;
        self.motion = fresh.motion;
        self.wall_dim = fresh.wall_dim;
        self.wall_home = fresh.wall_home;
        self.tab_style = fresh.tab_style;
    }
}

pub const WALLPAPER_LIMIT: usize = 8 * 1024 * 1024;

pub fn wallpaper(data: &str) -> Result<(&'static str, Vec<u8>), &'static str> {
    use base64::Engine;
    let (head, body) = data.split_once(',').ok_or("Это не картинка")?;
    if !head.ends_with(";base64") {
        return Err("Это не картинка");
    }
    if body.len() > WALLPAPER_LIMIT / 3 * 4 + 8 {
        return Err("Картинка больше 8 МБ");
    }
    let bytes = base64::engine::general_purpose::STANDARD.decode(body.trim()).map_err(|_| "Файл повреждён")?;
    let kind = match bytes.as_slice() {
        [0x89, b'P', b'N', b'G', ..] => "image/png",
        [0xFF, 0xD8, 0xFF, ..] => "image/jpeg",
        [b'G', b'I', b'F', b'8', ..] => "image/gif",
        [b'R', b'I', b'F', b'F', _, _, _, _, b'W', b'E', b'B', b'P', ..] => "image/webp",
        [_, _, _, _, b'f', b't', b'y', b'p', b'a', b'v', b'i', b'f', ..] => "image/avif",
        _ => return Err("Подходят PNG, JPEG, WebP, GIF и AVIF"),
    };
    if bytes.len() > WALLPAPER_LIMIT {
        return Err("Картинка больше 8 МБ");
    }
    Ok((kind, bytes))
}

#[derive(Clone, Serialize, Deserialize, Default, Debug)]
pub struct TabSet {
    pub name: String,
    pub tabs: Vec<Saved>,
    pub time: u64,
}

pub fn save_set(sets: &mut Vec<TabSet>, name: &str, tabs: Vec<Saved>) -> Option<usize> {
    let name: String = name.trim().chars().take(60).collect();
    let tabs: Vec<Saved> = tabs.into_iter().filter(|t| address::is_web(&t.url)).take(100).collect();
    if name.is_empty() || tabs.is_empty() {
        return None;
    }
    let count = tabs.len();
    sets.retain(|s| !s.name.eq_ignore_ascii_case(&name) && s.name.to_lowercase() != name.to_lowercase());
    sets.insert(0, TabSet { name, tabs, time: now() });
    sets.truncate(50);
    Some(count)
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

#[derive(Clone, Serialize, Deserialize, PartialEq, Debug)]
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
    pub readonly: bool,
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
        if self.readonly {
            return;
        }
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

#[derive(Serialize, PartialEq, Debug)]
pub struct Tile {
    pub url: String,
    pub title: String,
    pub icon: String,
}

#[derive(Default)]
pub struct Library {
    pub icons: std::collections::BTreeMap<String, String>,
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

    pub fn remember_icon(&mut self, url: &str, icon: &str) {
        let host = address::host(url);
        if host.is_empty() || icon.is_empty() || icon.len() > 4096 {
            return;
        }
        self.icons.insert(host, icon.into());
        if self.icons.len() > 600 {
            self.icons.pop_first();
        }
    }

    pub fn tiles(&self, settings: &Settings, limit: usize) -> Vec<Tile> {
        let mut seen = BTreeSet::new();
        let own = settings.tiles.iter().map(|t| (t.url.clone(), t.title.clone()));
        let auto = self
            .top(limit + settings.hidden.len() + settings.tiles.len())
            .into_iter()
            .filter(|v| !settings.hidden.contains(&v.title))
            .map(|v| (v.url, v.title));
        own.chain(auto)
            .filter(|(url, _)| seen.insert(address::host(url)))
            .take(limit)
            .map(|(url, title)| Tile {
                icon: self.icons.get(&address::host(&url)).cloned().unwrap_or_default(),
                url,
                title,
            })
            .collect()
    }

    pub fn merge(&mut self, bookmarks: Vec<Bookmark>, history: Vec<Visit>) -> (usize, usize) {
        let mut added = (0, 0);
        for mark in bookmarks {
            if address::is_web(&mark.url) && !self.bookmarked(&mark.url) {
                self.bookmarks.push(mark);
                added.0 += 1;
            }
        }
        let mut known: std::collections::HashSet<String> =
            self.history.iter().map(|v| v.url.clone()).collect();
        for visit in history.into_iter().rev() {
            if address::is_web(&visit.url) && known.insert(visit.url.clone()) {
                self.history.push(visit);
                added.1 += 1;
            }
        }
        if self.history.len() > HISTORY_LIMIT {
            let extra = self.history.len() - HISTORY_LIMIT;
            self.history.drain(..extra);
        }
        added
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
    fn own_tiles_first_hidden_skipped() {
        let mut lib = Library::default();
        for url in ["https://a.com/", "https://b.com/", "https://c.com/"] {
            lib.visit(url, "", 1);
        }
        lib.remember_icon("https://c.com/x", "https://c.com/i.png");
        let mut settings = Settings::default();
        settings.tiles.push(Bookmark { url: "https://c.com/".into(), title: "c.com".into() });
        settings.hidden.insert("a.com".into());
        let tiles = lib.tiles(&settings, 7);
        let names: Vec<_> = tiles.iter().map(|t| t.title.as_str()).collect();
        assert_eq!(names, ["c.com", "b.com"]);
        assert_eq!(tiles[0].icon, "https://c.com/i.png");
    }

    #[test]
    fn bad_values_are_rejected() {
        let old = Settings { wallpaper_type: "image/png".into(), wallpaper_rev: 4, ..Default::default() };
        let mut new = Settings {
            accent: "red; background:url(x)".into(),
            tab_color: "#AbC".into(),
            field_color: "#12345".into(),
            theme: "neon".into(),
            font: "Comic".into(),
            backdrop: "video".into(),
            wallpaper_type: "text/html".into(),
            font_size: f32::NAN,
            radius: 200,
            ai_width: 5,
            css: "a".repeat(30_000),
            ..Default::default()
        };
        new.sanitize(&old);
        assert_eq!((new.accent.as_str(), new.tab_color.as_str(), new.field_color.as_str()), ("", "#AbC", ""));
        assert_eq!((new.theme.as_str(), new.font.as_str(), new.backdrop.as_str()), ("dark", "system", "theme"));
        assert_eq!((new.wallpaper_type.as_str(), new.wallpaper_rev), ("image/png", 4));
        assert_eq!((new.font_size, new.radius, new.ai_width, new.css.len()), (13.0, 24, 280, 20_000));
        let mut picture = Settings { backdrop: "image".into(), ..Default::default() };
        picture.sanitize(&Settings::default());
        assert_eq!(picture.backdrop, "theme");
    }

    #[test]
    fn wallpapers_are_checked_by_content() {
        use base64::Engine;
        let encode = |b: &[u8]| base64::engine::general_purpose::STANDARD.encode(b);
        let png = format!("data:image/png;base64,{}", encode(b"\x89PNG\r\n\x1a\nrest"));
        assert_eq!(wallpaper(&png).unwrap().0, "image/png");
        let fake = format!("data:image/png;base64,{}", encode(b"<html><script>"));
        assert!(wallpaper(&fake).is_err());
        assert!(wallpaper("data:image/png,raw").is_err());
        assert!(wallpaper("nothing").is_err());
        let big = format!("data:image/jpeg;base64,{}", "A".repeat(WALLPAPER_LIMIT / 3 * 4 + 100));
        assert_eq!(wallpaper(&big).unwrap_err(), "Картинка больше 8 МБ");
    }

    #[test]
    fn tab_sets_replace_by_name_and_skip_internal_pages() {
        let page = |url: &str| Saved { url: url.into(), awake: true, ..Default::default() };
        let mut sets = Vec::new();
        assert_eq!(save_set(&mut sets, "  ", vec![page("https://a.com/")]), None);
        assert_eq!(save_set(&mut sets, "Работа", vec![page("crystal:settings")]), None);
        assert_eq!(save_set(&mut sets, "Работа", vec![page("https://a.com/"), page("crystal:history"), page("https://b.com/")]), Some(2));
        assert_eq!(save_set(&mut sets, "Учёба", vec![page("https://c.com/")]), Some(1));
        assert_eq!(save_set(&mut sets, "РАБОТА", vec![page("https://d.com/")]), Some(1));
        let names: Vec<_> = sets.iter().map(|s| s.name.as_str()).collect();
        assert_eq!(names, ["РАБОТА", "Учёба"]);
        assert_eq!(sets[0].tabs[0].url, "https://d.com/");
    }

    #[test]
    fn reset_keeps_everything_but_the_look() {
        let mut s = Settings { engine: "google".into(), sleep: 15, hue: 40, css: "x".into(), depth: 9, onboarded: true, ..Default::default() };
        s.reset_look();
        assert_eq!((s.engine.as_str(), s.sleep, s.onboarded), ("google", 15, true));
        assert_eq!((s.hue, s.css.as_str(), s.depth), (215, "", 3));
    }

    #[test]
    fn old_settings_files_keep_working() {
        let old: Settings = serde_json::from_str(r#"{"theme":"light","sleep":15,"onboarded":true}"#).unwrap();
        assert_eq!((old.theme.as_str(), old.sleep, old.onboarded), ("light", 15, true));
        assert_eq!((old.hue, old.depth, old.motion, old.backdrop.as_str()), (215, 3, true, "theme"));
        let text = serde_json::to_string(&old).unwrap();
        assert!(text.contains("\"fontSize\":13.0") && text.contains("\"sitesTheme\":\"auto\""));
    }

    #[test]
    fn broken_file_gives_defaults_and_is_kept() {
        let dir = std::env::temp_dir().join(format!("crystal-test-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("settings.json"), "{oops").unwrap();
        let disk = Disk { dir: dir.clone(), readonly: false };
        assert_eq!(disk.load::<Settings>("settings.json"), Settings::default());
        assert!(dir.join("settings.broken").exists());
        fs::write(dir.join("settings.json"), r#"{"sleep":15}"#).unwrap();
        let loaded: Settings = disk.load("settings.json");
        assert_eq!((loaded.sleep, loaded.engine.as_str()), (15, "duckduckgo"));
        disk.save("settings.json", &loaded);
        assert_eq!(disk.load::<Settings>("settings.json"), loaded);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn readonly_disk_never_writes() {
        let dir = std::env::temp_dir().join(format!("crystal-private-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let disk = Disk { dir: dir.clone(), readonly: true };
        disk.save("history.json", &vec![1, 2, 3]);
        assert!(!dir.join("history.json").exists());
        fs::remove_dir_all(dir).unwrap();
    }
}
