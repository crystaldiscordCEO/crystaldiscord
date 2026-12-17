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

pub fn suggest_url(text: &str, settings: &Settings) -> Option<String> {
    let text = text.trim();
    if text.is_empty() || text.chars().count() > 120 || text.starts_with("crystal:") || is_web(text) {
        return None;
    }
    let template = match settings.engine.as_str() {
        "google" => "https://suggestqueries.google.com/complete/search?client=firefox&ie=utf-8&oe=utf-8&q=%s",
        "bing" => "https://api.bing.com/osjson.aspx?query=%s",
        "brave" => "https://search.brave.com/api/suggest?q=%s",
        _ => "https://duckduckgo.com/ac/?type=list&q=%s",
    };
    Some(fill(template, text))
}

pub fn parse_suggestions(body: &[u8], typed: &str) -> Vec<String> {
    let Ok(value) = serde_json::from_slice::<serde_json::Value>(body) else { return Vec::new() };
    let typed = typed.trim().to_lowercase();
    let mut out: Vec<String> = Vec::new();
    for item in value.get(1).and_then(|v| v.as_array()).into_iter().flatten() {
        let Some(text) = item.as_str() else { continue };
        let text = text.trim();
        if text.is_empty() || text.to_lowercase() == typed || out.iter().any(|o| o.to_lowercase() == text.to_lowercase()) {
            continue;
        }
        out.push(text.to_string());
        if out.len() == 6 {
            break;
        }
    }
    out
}

pub fn is_web(url: &str) -> bool {
    url.starts_with("http://") || url.starts_with("https://")
}

pub fn is_internal(url: &str) -> bool {
    url.is_empty() || url.starts_with("crystal:")
}

const AUTH_HOSTS: &[&str] = &[
    "accounts.google.com",
    "appleid.apple.com",
    "login.microsoftonline.com",
    "login.live.com",
    "login.yahoo.com",
    "oauth.vk.com",
    "oauth.yandex.ru",
    "oauth.yandex.com",
    "oauth.telegram.org",
    "id.twitch.tv",
    "auth0.com",
    "okta.com",
    "secure.soundcloud.com",
];

pub fn is_auth_popup(url: &str) -> bool {
    let Ok(parsed) = Url::parse(url) else { return false };
    if parsed.scheme() != "https" && parsed.scheme() != "http" {
        return false;
    }
    let host = parsed.host_str().unwrap_or("");
    let bare = host.trim_start_matches("www.");
    let known = AUTH_HOSTS.iter().any(|a| bare == *a || host.ends_with(&format!(".{a}")));
    let query = parsed.query().unwrap_or("");
    let oauth_params = query.contains("client_id=")
        && (query.contains("redirect_uri=") || query.contains("response_type=") || query.contains("scope="));
    let path = parsed.path().to_ascii_lowercase();
    let oauth_path = path.contains("/oauth") || path.contains("/authorize") || path.ends_with("/signin") || path.contains("/connect/");
    known || oauth_params || (oauth_path && !query.is_empty())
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

    #[test]
    fn suggestions_follow_the_engine_and_skip_addresses() {
        let mut settings = Settings::default();
        assert!(suggest_url("кот", &settings).unwrap().starts_with("https://duckduckgo.com/ac/?type=list&q=%D0%BA"));
        settings.engine = "google".into();
        assert!(suggest_url("rust lang", &settings).unwrap().ends_with("q=rust+lang"));
        assert_eq!(suggest_url("https://example.com", &settings), None);
        assert_eq!(suggest_url("crystal:settings", &settings), None);
        assert_eq!(suggest_url("   ", &settings), None);
    }

    #[test]
    fn auth_popups_are_recognized_but_normal_links_are_not() {
        assert!(is_auth_popup("https://accounts.google.com/o/oauth2/auth?client_id=1&redirect_uri=x&response_type=code"));
        assert!(is_auth_popup("https://appleid.apple.com/auth/authorize?client_id=1&redirect_uri=x"));
        assert!(is_auth_popup("https://www.facebook.com/v18.0/dialog/oauth?client_id=1&redirect_uri=x&scope=email"));
        assert!(is_auth_popup("https://secure.soundcloud.com/connect?client_id=1&redirect_uri=x"));
        assert!(is_auth_popup("https://example.com/oauth/authorize?client_id=1&scope=read"));
        assert!(!is_auth_popup("https://news.example.com/articles/2026/story.html"));
        assert!(!is_auth_popup("https://example.com/login"));
        assert!(!is_auth_popup("https://example.com/account?tab=profile"));
        assert!(!is_auth_popup("crystal:settings"));
    }

    #[test]
    fn suggestions_are_parsed_from_opensearch_json() {
        let body = r#"["кот",["кот","Кот в сапогах","кот бегемот","кот в сапогах",5]]"#;
        assert_eq!(parse_suggestions(body.as_bytes(), "Кот"), vec!["Кот в сапогах", "кот бегемот"]);
        assert!(parse_suggestions(b"<html>", "x").is_empty());
        assert!(parse_suggestions(br#"{"a":1}"#, "x").is_empty());
    }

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
