use crate::store::Settings;
use url::Url;

pub const ENGINES: [(&str, &str, &str); 5] = [
    ("duckduckgo", "DuckDuckGo", "https://duckduckgo.com/?q=%s"),
    ("google", "Google", "https://www.google.com/search?q=%s"),
    ("bing", "Bing", "https://www.bing.com/search?q=%s"),
    ("brave", "Brave Search", "https://search.brave.com/search?q=%s"),
    ("startpage", "Startpage", "https://www.startpage.com/sp/search?query=%s"),
];

pub const SERVICES: [(&str, &str, &str, &str); 5] = [
    (
        "google",
        "Google AI Mode",
        "https://www.google.com/search?udm=50",
        "https://www.google.com/search?udm=50&q=%s",
    ),
    (
        "chatgpt",
        "ChatGPT",
        "https://chatgpt.com/",
        "https://chatgpt.com/?q=%s",
    ),
    (
        "claude",
        "Claude",
        "https://claude.ai/new",
        "https://claude.ai/new?q=%s",
    ),
    (
        "perplexity",
        "Perplexity",
        "https://www.perplexity.ai/",
        "https://www.perplexity.ai/search?q=%s",
    ),
    (
        "duck",
        "Duck.ai",
        "https://duck.ai/",
        "https://duckduckgo.com/?q=%s&ia=chat&duckai=1",
    ),
];

fn fill(template: &str, text: &str) -> String {
    let query: String = url::form_urlencoded::byte_serialize(text.trim().as_bytes()).collect();
    template.replace("%s", &query)
}

pub fn is_web(url: &str) -> bool {
    url.starts_with("http://") || url.starts_with("https://")
}

pub fn is_internal(url: &str) -> bool {
    url.is_empty() || url.starts_with("crystal:")
}

pub fn host(url: &str) -> String {
    if !is_web(url) {
        return String::new();
    }
    Url::parse(url)
        .ok()
        .and_then(|u| u.host_str().map(|h| h.trim_start_matches("www.").to_string()))
        .unwrap_or_default()
}

fn looks_like_host(text: &str) -> bool {
    if text.contains(char::is_whitespace) {
        return false;
    }
    let authority = text.split(['/', '?', '#']).next().unwrap_or("");
    let (name, port) = match authority.rsplit_once(':') {
        Some((name, port)) => (name, Some(port)),
        None => (authority, None),
    };
    if port.is_some_and(|p| p.parse::<u16>().is_err()) || name.is_empty() {
        return false;
    }
    if name.eq_ignore_ascii_case("localhost") || name.parse::<std::net::Ipv4Addr>().is_ok() {
        return true;
    }
    let Some((rest, zone)) = name.rsplit_once('.') else {
        return false;
    };
    let zone_ok = zone.chars().count() >= 2
        && (zone.chars().all(char::is_alphabetic) || zone.to_lowercase().starts_with("xn--"));
    zone_ok
        && rest.split('.').all(|part| {
            !part.is_empty() && part.chars().all(|c| c.is_alphanumeric() || c == '-' || c == '_')
        })
}

pub fn search_url(text: &str, settings: &Settings) -> String {
    let template = if settings.engine == "custom" && settings.custom_engine.contains("%s") {
        settings.custom_engine.as_str()
    } else {
        ENGINES
            .iter()
            .find(|e| e.0 == settings.engine)
            .unwrap_or(&ENGINES[0])
            .2
    };
    fill(template, text)
}

pub fn resolve(text: &str, settings: &Settings) -> String {
    let text = text.trim();
    let lower = text.to_lowercase();
    if text.is_empty() || lower.starts_with("crystal:") {
        return lower;
    }
    let known = ["http://", "https://", "file:///", "about:blank", "chrome-extension://"];
    if known.iter().any(|p| lower.starts_with(p)) && Url::parse(text).is_ok() {
        return text.to_string();
    }
    if looks_like_host(text) {
        let local = lower.starts_with("localhost")
            || lower
                .split(['/', ':', '?', '#'])
                .next()
                .is_some_and(|h| h.parse::<std::net::Ipv4Addr>().is_ok());
        let candidate = format!("{}://{}", if local { "http" } else { "https" }, text);
        if let Ok(url) = Url::parse(&candidate) {
            return url.to_string();
        }
    }
    search_url(text, settings)
}

pub fn ai_url(text: &str, settings: &Settings) -> String {
    let service = SERVICES
        .iter()
        .find(|s| s.0 == settings.ai)
        .unwrap_or(&SERVICES[0]);
    if text.trim().is_empty() {
        service.2.to_string()
    } else {
        fill(service.3, text)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn go(text: &str) -> String {
        resolve(text, &Settings::default())
    }

    #[test]
    fn addresses_open_directly() {
        assert_eq!(go("example.com"), "https://example.com/");
        assert_eq!(go(" https://a.b/c?d=1 "), "https://a.b/c?d=1");
        assert_eq!(go("localhost:3000/x"), "http://localhost:3000/x");
        assert_eq!(go("192.168.0.1"), "http://192.168.0.1/");
        assert_eq!(go("пример.рф"), "https://xn--e1afmkfd.xn--p1ai/");
    }

    #[test]
    fn everything_else_is_a_search() {
        for text in ["1.5 + 2", "1.5", "что такое site.ru", "rust", "a:b", "javascript:alert(1)", "file.", "..."] {
            assert!(go(text).starts_with("https://duckduckgo.com/?q="), "{text}");
        }
        assert_eq!(go("a&b c"), "https://duckduckgo.com/?q=a%26b+c");
    }

    #[test]
    fn broken_custom_engine_falls_back() {
        let mut settings = Settings {
            engine: "custom".into(),
            custom_engine: "https://x.y/".into(),
            ..Default::default()
        };
        assert!(resolve("q", &settings).starts_with("https://duckduckgo.com"));
        settings.custom_engine = "https://x.y/?s=%s".into();
        assert_eq!(resolve("q", &settings), "https://x.y/?s=q");
    }

    #[test]
    fn hosts() {
        assert_eq!(host("https://www.a.com/x"), "a.com");
        assert_eq!(host("crystal:settings"), "");
    }
}
