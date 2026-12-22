use crate::address;
use crate::store::{Settings, now, replace};
use adblock::lists::ParseOptions;
use adblock::request::Request;
use adblock::{Engine, FilterSet};
use std::fs;
use std::path::Path;
use std::process::Command;

const LISTS: [(&str, &[&str]); 4] = [
    (
        "easylist",
        &[
            "https://easylist.to/easylist/easylist.txt",
            "https://ublockorigin.github.io/uAssets/thirdparties/easylist.txt",
            "https://raw.githubusercontent.com/uBlockOrigin/uAssets/gh-pages/thirdparties/easylist.txt",
        ],
    ),
    (
        "easyprivacy",
        &[
            "https://easylist.to/easylist/easyprivacy.txt",
            "https://ublockorigin.github.io/uAssets/thirdparties/easyprivacy.txt",
            "https://raw.githubusercontent.com/uBlockOrigin/uAssets/gh-pages/thirdparties/easyprivacy.txt",
        ],
    ),
    ("ruadlist", &["https://easylist-downloads.adblockplus.org/advblock.txt"]),
    (
        "ublock",
        &[
            "https://ublockorigin.github.io/uAssets/filters/filters.txt",
            "https://raw.githubusercontent.com/uBlockOrigin/uAssets/gh-pages/filters/filters.txt",
        ],
    ),
];
const COOKIES: (&str, &[&str]) = (
    "cookies",
    &[
        "https://ublockorigin.github.io/uAssets/filters/annoyances-cookies.txt",
        "https://raw.githubusercontent.com/uBlockOrigin/uAssets/gh-pages/filters/annoyances-cookies.txt",
    ],
);
const FRESH: u64 = 4 * 86400;
const BINARY: &str = "filters.bin";
const GENERIC: &str = "generic.txt";
const PROCEDURAL: [&str; 12] = [
    ":has-text(", ":-abp-", ":xpath(", ":upward(", ":remove(", ":style(", ":matches-", ":watch-attr(", ":min-text-length(", ":others(", ":remove-attr(", ":remove-class(",
];

#[derive(Default)]
pub struct Shield {
    engine: Option<Engine>,
    generic: Vec<String>,
    count: usize,
}

fn age(path: &Path) -> u64 {
    fs::metadata(path)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.elapsed().ok())
        .map_or(u64::MAX, |d| d.as_secs())
}

fn looks_like_list(path: &Path) -> bool {
    fs::read(path).is_ok_and(|b| {
        let head = String::from_utf8_lossy(&b[..b.len().min(4096)]).into_owned();
        b.len() > 10_000 && (head.starts_with("[Adblock") || head.contains("! Title:"))
    })
}

fn keep(line: &str) -> bool {
    let line = line.trim();
    !(line.is_empty()
        || line.starts_with('!')
        || line.starts_with('[')
        || line.contains("#?#")
        || line.contains("#$#")
        || line.contains("##+js(")
        || line.contains("#@#+js("))
}

fn generic_selector(line: &str) -> Option<&str> {
    let selector = line.trim().strip_prefix("##")?;
    let led = selector.starts_with('.') || selector.starts_with('#');
    (led && !selector.starts_with("+js") && !PROCEDURAL.iter().any(|p| selector.contains(p))).then_some(selector)
}

fn ident(text: &str) -> usize {
    let bytes = text.as_bytes();
    let mut i = 0;
    if bytes.first() == Some(&b'-') {
        i = 1;
    }
    match bytes.get(i) {
        Some(c) if c.is_ascii_alphabetic() || *c == b'_' => {}
        _ => return 0,
    }
    while bytes.get(i).is_some_and(|c| c.is_ascii_alphanumeric() || *c == b'_' || *c == b'-') {
        i += 1;
    }
    i
}

pub fn safe(selector: &str) -> bool {
    let mut rest = selector.trim();
    if rest.is_empty() {
        return false;
    }
    loop {
        let before = rest.len();
        let tag = rest.bytes().take_while(|c| c.is_ascii_lowercase() || c.is_ascii_digit()).count();
        if tag > 0 && !rest.as_bytes()[0].is_ascii_lowercase() {
            return false;
        }
        rest = &rest[tag..];
        while let Some(next) = rest.strip_prefix('.').or_else(|| rest.strip_prefix('#')) {
            let n = ident(next);
            if n == 0 {
                return false;
            }
            rest = &next[n..];
        }
        if rest.len() == before {
            return false;
        }
        let trimmed = rest.trim_start();
        if trimmed.is_empty() {
            return true;
        }
        rest = trimmed;
        if let Some(after) = rest.strip_prefix('>').or_else(|| rest.strip_prefix('+')).or_else(|| rest.strip_prefix('~')) {
            rest = after.trim_start();
        }
        if rest.is_empty() {
            return false;
        }
    }
}

fn compile(texts: &[String]) -> (Vec<u8>, String) {
    let mut set = FilterSet::new(false);
    let mut generic = std::collections::BTreeSet::new();
    for text in texts {
        let mut slim = String::with_capacity(text.len());
        for line in text.lines().filter(|l| keep(l)) {
            if let Some(selector) = generic_selector(line) {
                generic.insert(selector.to_string());
            }
            slim.push_str(line);
            slim.push('\n');
        }
        set.add_filter_list(slim, ParseOptions::default());
    }
    let generic: Vec<String> = generic.into_iter().collect();
    (Engine::new_with_filter_set(set).serialize(), generic.join("\n"))
}

pub fn stale(dir: &Path) -> bool {
    age(&dir.join(BINARY)) > FRESH || !dir.join(GENERIC).exists()
}

fn download(store: &Path, name: &str, urls: &[&str]) -> Option<String> {
    let path = store.join(format!("{name}.txt"));
    if age(&path) > FRESH || !looks_like_list(&path) {
        for url in urls {
            let part = store.join(format!("{name}-{}.new", now()));
            if crate::system::fetch(url, &part) && looks_like_list(&part) {
                let _ = fs::rename(&part, &path);
                break;
            }
            let _ = fs::remove_file(&part);
        }
    }
    fs::read(&path).ok().map(|bytes| String::from_utf8_lossy(&bytes).into_owned())
}

pub fn build(dir: &Path, cookies: bool) -> bool {
    let store = dir.join("lists");
    let _ = fs::create_dir_all(&store);
    let mut texts: Vec<String> = LISTS.iter().filter_map(|(name, urls)| download(&store, name, urls)).collect();
    if texts.is_empty() {
        return false;
    }
    if cookies {
        if let Some(text) = download(&store, COOKIES.0, COOKIES.1) {
            texts.push(text);
        }
    }
    let (binary, generic) = compile(&texts);
    replace(&dir.join(GENERIC), generic.as_bytes()).is_ok() && replace(&dir.join(BINARY), &binary).is_ok()
}

pub fn build_in_child(dir: &Path, cookies: bool) -> bool {
    let Ok(exe) = std::env::current_exe() else {
        return false;
    };
    let mut command = Command::new(exe);
    command.arg("--build-filters").arg(dir);
    if cookies {
        command.arg("--cookies");
    }
    command.status().is_ok_and(|s| s.success())
}

impl Shield {
    pub fn load(&mut self, dir: &Path) -> bool {
        let Ok(bytes) = fs::read(dir.join(BINARY)) else {
            return false;
        };
        let generic = fs::read_to_string(dir.join(GENERIC)).unwrap_or_default();
        self.load_bytes(&bytes, &generic)
    }

    fn load_bytes(&mut self, bytes: &[u8], generic: &str) -> bool {
        let mut engine = Engine::default();
        let ok = engine.deserialize(bytes).is_ok();
        if ok {
            self.engine = Some(engine);
            self.generic = if cfg!(windows) {
                self.count = generic.lines().filter(|l| !l.is_empty()).count();
                Vec::new()
            } else {
                generic.lines().filter(|l| !l.is_empty()).map(String::from).collect()
            };
        }
        ok
    }

    pub fn rules(&self) -> usize {
        self.generic.len().max(self.count)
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

    pub fn hidden(&self, page: &str, classes: &[String], ids: &[String], first: bool) -> String {
        let Some(engine) = &self.engine else { return String::new() };
        let found = engine.url_cosmetic_resources(page);
        let mut css = String::new();
        if first {
            for selector in &found.hide_selectors {
                css.push_str(selector);
                css.push_str("{display:none!important}");
            }
        }
        if !found.generichide && (!classes.is_empty() || !ids.is_empty()) {
            let selectors = engine.hidden_class_id_selectors(classes, ids, &found.exceptions);
            let (plain, other): (Vec<&String>, Vec<&String>) = selectors.iter().partition(|s| safe(s));
            for chunk in plain.chunks(120) {
                css.push_str(&chunk.iter().map(|s| s.as_str()).collect::<Vec<_>>().join(","));
                css.push_str("{display:none!important}");
            }
            for selector in other {
                css.push_str(selector);
                css.push_str("{display:none!important}");
            }
        }
        css
    }

    pub fn style(&self, page: &str) -> Option<String> {
        let found = self.engine.as_ref()?.url_cosmetic_resources(page);
        let mut css = String::new();
        for selector in &found.hide_selectors {
            css.push_str(selector);
            css.push_str("{display:none!important}");
        }
        if !found.generichide {
            let mut group: Vec<&str> = Vec::new();
            let flush = |group: &mut Vec<&str>, css: &mut String| {
                if !group.is_empty() {
                    css.push_str(&group.join(","));
                    css.push_str("{display:none!important}");
                    group.clear();
                }
            };
            for selector in &self.generic {
                if found.exceptions.contains(selector) {
                    continue;
                }
                if safe(selector) {
                    group.push(selector);
                    if group.len() == 120 {
                        flush(&mut group, &mut css);
                    }
                } else {
                    css.push_str(selector);
                    css.push_str("{display:none!important}");
                }
            }
            flush(&mut group, &mut css);
        }
        (!css.is_empty()).then_some(css)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn shield() -> Shield {
        let text = "[Adblock Plus 2.0]\n! comment\n||ads.com^\n||cdn.com/ad.js$script\n@@||ads.com/ok.js\n||frame.com^$subdocument\n##.generic\n###top-ad\n##.x:has-text(Ad)\nsite.com##.banner\nkeep.com#@#.generic\n@@||quiet.com^$generichide\n";
        let (binary, generic) = compile(&[text.into()]);
        let mut shield = Shield::default();
        assert!(shield.load_bytes(&binary, &generic));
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
        let site = s.style("https://site.com/x").unwrap();
        assert!(site.contains(".banner{display:none!important}"));
        assert!(site.contains("#top-ad,.generic{display:none!important}"));
        let other = s.style("https://other.com/").unwrap();
        assert!(!other.contains(".banner") && other.contains(".generic"));
        assert!(!other.contains("has-text"));
        let kept = s.style("https://keep.com/").unwrap();
        assert!(!kept.contains(".generic") && kept.contains("#top-ad"));
        assert!(s.style("https://quiet.com/").is_none());
        assert_eq!(s.rules(), 2);
    }

    #[test]
    fn only_plain_selectors_are_grouped() {
        for good in [".ad", "#top-ad", "div.ad-box", ".a > .b", "#x .y-z", "-x"] {
            assert_eq!(safe(good), good != "-x", "{good}");
        }
        for bad in [".1ad", "div[id^=ad]", ".a:hover", "", ".a >", "A.b", ".a,.b"] {
            assert!(!safe(bad), "{bad}");
        }
    }

    #[test]
    fn works_without_lists() {
        let mut s = Shield::default();
        assert!(!s.load_bytes(b"junk", ""));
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

#[cfg(test)]
mod real {
    use super::*;

    #[test]
    #[ignore]
    fn real_lists_block_real_ads() {
        let dir = std::env::var("CRYSTAL_LISTS").unwrap();
        let texts: Vec<String> = ["easylist.txt", "easyprivacy.txt", "filters.txt"]
            .iter()
            .map(|f| fs::read_to_string(Path::new(&dir).join(f)).unwrap())
            .collect();
        let started = std::time::Instant::now();
        let (binary, generic) = compile(&texts);
        println!("compile {:?}, binary {} KB, generic {} rules", started.elapsed(), binary.len() / 1024, generic.lines().count());
        let mut s = Shield::default();
        assert!(s.load_bytes(&binary, &generic));
        let page = "https://news.example.com/article";
        for (url, kind) in [
            ("https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js", "script"),
            ("https://securepubads.g.doubleclick.net/tag/js/gpt.js", "script"),
            ("https://www.google-analytics.com/analytics.js", "script"),
            ("https://mc.yandex.ru/metrika/tag.js", "script"),
            ("https://an.yandex.ru/system/context.js", "script"),
        ] {
            assert!(s.blocks(url, page, kind), "{url}");
        }
        for (url, kind) in [("https://news.example.com/app.js", "script"), ("https://www.youtube.com/s/player/base.js", "script"), ("https://accounts.google.com/gsi/client", "script")] {
            assert!(!s.blocks(url, page, kind), "{url}");
        }
        let started = std::time::Instant::now();
        let css = s.style(page).unwrap();
        println!("style {:?}, {} KB", started.elapsed(), css.len() / 1024);
        assert!(css.contains(".adsbygoogle"));
        let classes: Vec<String> = ["adsbygoogle", "article", "menu", "ad-banner", "content"].iter().map(|s| s.to_string()).collect();
        let ids: Vec<String> = ["main", "top-ads"].iter().map(|s| s.to_string()).collect();
        let started = std::time::Instant::now();
        let lazy = s.hidden(page, &classes, &ids, true);
        println!("lazy {:?}, {} bytes: {}", started.elapsed(), lazy.len(), &lazy[..lazy.len().min(300)]);
        assert!(lazy.contains(".adsbygoogle") && !lazy.contains(".article{") && lazy.len() < 60_000);
        let more = s.hidden(page, &classes, &ids, false);
        println!("later batch {} bytes: {more}", more.len());
        assert!(more.contains("#top-ads") && more.len() < 2_000);
        assert!(s.hidden(page, &[], &[], false).is_empty());
    }

    #[test]
    #[ignore]
    fn youtube_player_stays_reachable() {
        let dir = std::env::var("CRYSTAL_LISTS").unwrap();
        let texts: Vec<String> = ["easylist.txt", "easyprivacy.txt", "ruadlist.txt", "filters.txt"]
            .iter()
            .map(|f| fs::read_to_string(Path::new(&dir).join(f)).unwrap())
            .collect();
        let (binary, generic) = compile(&texts);
        let mut s = Shield::default();
        assert!(s.load_bytes(&binary, &generic));
        let page = "https://www.youtube.com/watch?v=abc";
        let blocked: Vec<&str> = [
            ("https://www.youtube.com/youtubei/v1/player?prettyPrint=false", "xmlhttprequest"),
            ("https://www.youtube.com/youtubei/v1/get_watch?prettyPrint=false", "xmlhttprequest"),
            ("https://www.youtube.com/youtubei/v1/next?prettyPrint=false", "xmlhttprequest"),
            ("https://www.youtube.com/youtubei/v1/browse?prettyPrint=false", "xmlhttprequest"),
            ("https://www.youtube.com/youtubei/v1/reel/reel_watch_sequence", "xmlhttprequest"),
            ("https://www.youtube.com/youtubei/v1/att/get?prettyPrint=false", "xmlhttprequest"),
            ("https://www.youtube.com/youtubei/v1/log_event?alt=json", "xmlhttprequest"),
            ("https://jnn-pa.googleapis.com/$rpc/google.internal.waa.v1.Waa/Create", "xmlhttprequest"),
            ("https://www.google.com/js/th/abc.js", "script"),
            ("https://rr1---sn-ab.googlevideo.com/videoplayback?expire=1&id=2", "xmlhttprequest"),
            ("https://rr1---sn-ab.googlevideo.com/generate_204", "image"),
            ("https://www.youtube.com/s/player/abc/player_ias.vflset/ru_RU/base.js", "script"),
            ("https://www.youtube.com/api/stats/playback?ns=yt", "xmlhttprequest"),
            ("https://www.youtube.com/api/stats/watchtime?ns=yt", "xmlhttprequest"),
            ("https://i.ytimg.com/vi/abc/hqdefault.jpg", "image"),
            ("https://yt3.ggpht.com/abc", "image"),
        ]
        .into_iter()
        .filter(|(url, kind)| s.blocks(url, page, kind))
        .map(|(url, _)| url)
        .collect();
        assert!(blocked.is_empty(), "{blocked:?}");
        for (url, kind) in [
            ("https://www.youtube.com/pagead/interaction/?ai=1", "xmlhttprequest"),
            ("https://googleads.g.doubleclick.net/pagead/id", "xmlhttprequest"),
            ("https://www.youtube.com/api/stats/ads?ver=2", "xmlhttprequest"),
            ("https://www.youtube.com/youtubei/v1/player/ad_break?prettyPrint=false", "xmlhttprequest"),
            ("https://www.youtube.com/api/stats/qoe?event=streamingstats", "xmlhttprequest"),
            ("https://www.youtube.com/ptracking?ei=1", "xmlhttprequest"),
        ] {
            println!("{} {url}", if s.blocks(url, page, kind) { "blocked" } else { "passes " });
        }
    }
}
