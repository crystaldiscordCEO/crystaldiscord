use crate::address;
use crate::store::{Settings, now, replace};
use adblock::lists::ParseOptions;
use adblock::request::Request;
use adblock::{Engine, FilterSet};
use std::fs;
use std::path::Path;
use std::process::Command;

const LISTS: [(&str, &str); 3] = [
    ("easylist", "https://easylist.to/easylist/easylist.txt"),
    ("easyprivacy", "https://easylist.to/easylist/easyprivacy.txt"),
    ("ruadlist", "https://easylist-downloads.adblockplus.org/advblock.txt"),
];
const FRESH: u64 = 4 * 86400;
const BINARY: &str = "filters.bin";

#[derive(Default)]
pub struct Shield {
    engine: Option<Engine>,
}

fn age(path: &Path) -> u64 {
    fs::metadata(path)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.elapsed().ok())
        .map_or(u64::MAX, |d| d.as_secs())
}

fn looks_like_list(path: &Path) -> bool {
    fs::read(path).is_ok_and(|b| b.len() > 10_000 && b.starts_with(b"[Adblock"))
}

fn compile(texts: &[String]) -> Vec<u8> {
    let mut set = FilterSet::new(false);
    for text in texts {
        let slim: String = text
            .lines()
            .filter(|l| !l.starts_with("##") && !l.starts_with('!') && !l.contains("#?#"))
            .flat_map(|l| [l, "\n"])
            .collect();
        set.add_filter_list(slim, ParseOptions::default());
    }
    Engine::new_with_filter_set(set).serialize()
}

pub fn stale(dir: &Path) -> bool {
    age(&dir.join(BINARY)) > FRESH
}

pub fn build(dir: &Path) -> bool {
    let store = dir.join("lists");
    let _ = fs::create_dir_all(&store);
    let mut texts = Vec::new();
    for (name, url) in LISTS {
        let path = store.join(format!("{name}.txt"));
        if age(&path) > FRESH {
            let part = store.join(format!("{name}-{}.new", now()));
            if crate::system::fetch(url, &part) && looks_like_list(&part) {
                let _ = fs::rename(&part, &path);
            } else {
                let _ = fs::remove_file(&part);
            }
        }
        if let Ok(bytes) = fs::read(&path) {
            texts.push(String::from_utf8_lossy(&bytes).into_owned());
        }
    }
    !texts.is_empty() && replace(&dir.join(BINARY), &compile(&texts)).is_ok()
}

pub fn build_in_child(dir: &Path) -> bool {
    let Ok(exe) = std::env::current_exe() else {
        return false;
    };
    let mut command = Command::new(exe);
    command.arg("--build-filters").arg(dir);
    command.status().is_ok_and(|s| s.success())
}

impl Shield {
    pub fn load(&mut self, dir: &Path) -> bool {
        let Ok(bytes) = fs::read(dir.join(BINARY)) else {
            return false;
        };
        self.load_bytes(&bytes)
    }

    fn load_bytes(&mut self, bytes: &[u8]) -> bool {
        let mut engine = Engine::default();
        let ok = engine.deserialize(bytes).is_ok();
        if ok {
            self.engine = Some(engine);
        }
        ok
    }

    pub fn ready(&self) -> bool {
        self.engine.is_some()
    }

    pub fn guards(settings: &Settings, page: &str) -> bool {
        settings.shield && address::is_web(page) && !settings.allowed.contains(&address::host(page))
    }

    pub fn blocks(&self, url: &str, page: &str, kind: &str) -> bool {
        let Some(engine) = &self.engine else {
            return false;
        };
        Request::new(url, page, kind, "get")
            .is_ok_and(|r| engine.check_network_request(&r).should_block())
    }

    pub fn style(&self, page: &str) -> Option<String> {
        let found = self.engine.as_ref()?.url_cosmetic_resources(page);
        if found.hide_selectors.is_empty() {
            return None;
        }
        Some(
            found
                .hide_selectors
                .iter()
                .map(|s| format!("{s}{{display:none!important}}"))
                .collect(),
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn shield() -> Shield {
        let text = "||ads.com^\n||cdn.com/ad.js$script\n@@||ads.com/ok.js\n||frame.com^$subdocument\n##.generic\nsite.com##.banner\n";
        let mut shield = Shield::default();
        assert!(shield.load_bytes(&compile(&[text.into()])));
        shield
    }

    #[test]
    fn blocks_by_rule_type_and_exception() {
        let s = shield();
        let page = "https://site.com/";
        assert!(s.blocks("https://x.ads.com/a.png", page, "image"));
        assert!(!s.blocks("https://ads.com/ok.js", page, "script"));
        assert!(s.blocks("https://cdn.com/ad.js", page, "script"));
        assert!(!s.blocks("https://cdn.com/ad.js", page, "image"));
        assert!(s.blocks("https://frame.com/", page, "subdocument"));
        assert!(!s.blocks("https://site.com/app.js", page, "script"));
        assert!(!s.blocks("garbage", page, "script"));
    }

    #[test]
    fn styles_only_for_the_site() {
        let s = shield();
        assert_eq!(
            s.style("https://site.com/x").as_deref(),
            Some(".banner{display:none!important}")
        );
        assert!(s.style("https://other.com/").is_none());
    }

    #[test]
    fn works_without_lists() {
        let mut s = Shield::default();
        assert!(!s.load_bytes(b"junk"));
        assert!(!s.ready() && !s.blocks("https://ads.com/", "https://a.com/", "image"));
    }

    #[test]
    fn site_switch() {
        let mut settings = Settings::default();
        assert!(Shield::guards(&settings, "https://www.a.com/"));
        settings.allowed.insert("a.com".into());
        assert!(!Shield::guards(&settings, "https://www.a.com/"));
        assert!(!Shield::guards(&settings, "crystal:history"));
    }
}
