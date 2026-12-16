use crate::tunnel::{Peer, public_key, random32};
use base64::Engine as _;
use base64::engine::general_purpose::STANDARD as B64;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};

pub const WARP_HOST: &str = "api.cloudflareclient.com";
pub const WARP_PATH: &str = "/v0a5641/reg";
pub const WARP_AGENT: &str = "1.1.1.1/6.38.9-5641 (Android 16.0.0)";
pub const WARP_CLIENT: &str = "a-6.38.9-5641";
const WARP_PORTS: [u16; 4] = [2408, 500, 1701, 4500];

#[derive(Clone, Serialize, Deserialize, Debug, PartialEq, Default)]
#[serde(default)]
pub struct Profile {
    pub kind: String,
    pub name: String,
    pub private_key: String,
    pub public_key: String,
    pub preshared_key: Option<String>,
    pub endpoint: String,
    pub alternates: Vec<String>,
    pub address: String,
    pub address6: Option<String>,
    pub dns: String,
    pub mtu: u16,
    pub reserved: [u8; 3],
    pub keepalive: u16,
    pub device: Option<String>,
    pub token: Option<String>,
}

#[derive(Clone, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct Stored {
    pub profile: Option<Profile>,
    pub on: bool,
}

fn key(text: &str) -> Result<[u8; 32], String> {
    let bytes = B64.decode(text.trim()).map_err(|_| "Ключ записан неверно".to_string())?;
    bytes.try_into().map_err(|_| "Ключ должен быть длиной 32 байта".to_string())
}

fn strip_mask(text: &str) -> &str {
    text.split('/').next().unwrap_or(text).trim()
}

impl Profile {
    pub fn peer(&self) -> Result<Peer, String> {
        let address: Ipv4Addr = strip_mask(&self.address).parse().map_err(|_| "Нужен IPv4-адрес интерфейса".to_string())?;
        let address6 = self.address6.as_deref().and_then(|a| strip_mask(a).parse::<Ipv6Addr>().ok());
        let dns: IpAddr = self.dns.trim().parse().unwrap_or(IpAddr::V4(Ipv4Addr::new(1, 1, 1, 1)));
        if self.endpoint.trim().is_empty() {
            return Err("Не указан адрес сервера".into());
        }
        Ok(Peer {
            private: key(&self.private_key)?,
            public: key(&self.public_key)?,
            preshared: match &self.preshared_key {
                Some(text) if !text.trim().is_empty() => Some(key(text)?),
                _ => None,
            },
            endpoint: self.endpoint.trim().to_string(),
            alternates: self.alternates.clone(),
            address,
            address6,
            dns,
            mtu: if self.mtu == 0 { 1280 } else { self.mtu as usize },
            reserved: self.reserved,
            keepalive: if self.keepalive == 0 { 25 } else { self.keepalive },
        })
    }

    pub fn host(&self) -> String {
        self.endpoint.rsplit_once(':').map_or(self.endpoint.clone(), |(h, _)| h.trim_matches(['[', ']']).to_string())
    }
}

pub fn parse_conf(text: &str) -> Result<Profile, String> {
    let mut section = String::new();
    let mut profile = Profile { kind: "custom".into(), ..Default::default() };
    let mut dns_set = false;
    for raw in text.lines() {
        let line = raw.split('#').next().unwrap_or("").trim();
        if line.is_empty() {
            continue;
        }
        if line.starts_with('[') && line.ends_with(']') {
            section = line[1..line.len() - 1].trim().to_lowercase();
            continue;
        }
        let Some((name, value)) = line.split_once('=') else { continue };
        let name = name.trim().to_lowercase();
        let value = value.trim();
        match (section.as_str(), name.as_str()) {
            ("interface", "privatekey") => profile.private_key = value.into(),
            ("interface", "address") => {
                for part in value.split(',').map(str::trim) {
                    let ip = strip_mask(part);
                    if ip.parse::<Ipv4Addr>().is_ok() && profile.address.is_empty() {
                        profile.address = ip.into();
                    } else if ip.parse::<Ipv6Addr>().is_ok() && profile.address6.is_none() {
                        profile.address6 = Some(ip.into());
                    }
                }
            }
            ("interface", "dns") if !dns_set => {
                if let Some(ip) = value.split(',').map(str::trim).find(|v| v.parse::<IpAddr>().is_ok()) {
                    profile.dns = ip.into();
                    dns_set = true;
                }
            }
            ("interface", "mtu") => profile.mtu = value.parse().unwrap_or(0),
            ("peer", "publickey") if profile.public_key.is_empty() => profile.public_key = value.into(),
            ("peer", "presharedkey") => profile.preshared_key = Some(value.into()),
            ("peer", "endpoint") if profile.endpoint.is_empty() => profile.endpoint = value.into(),
            ("peer", "persistentkeepalive") => profile.keepalive = value.parse().unwrap_or(25),
            _ => {}
        }
    }
    if profile.private_key.is_empty() || profile.public_key.is_empty() {
        return Err("В тексте нет ключей WireGuard: нужен раздел [Interface] с PrivateKey и [Peer] с PublicKey".into());
    }
    if profile.endpoint.is_empty() {
        return Err("В разделе [Peer] нет Endpoint, адреса сервера".into());
    }
    if profile.address.is_empty() {
        return Err("В разделе [Interface] нет IPv4-адреса в Address".into());
    }
    if profile.dns.is_empty() {
        profile.dns = "1.1.1.1".into();
    }
    if profile.public_key.trim() == "bmXOC+F1FxEMF9dyiK2H5/1SUtzH0JuVo51h2wPfgyo=" {
        profile.kind = "warp".into();
        profile.name = "Cloudflare WARP".into();
        profile.alternates = warp_alternates(&profile.endpoint);
    } else {
        profile.name = format!("Свой сервер {}", profile.host());
    }
    profile.peer()?;
    Ok(profile)
}

fn warp_alternates(endpoint: &str) -> Vec<String> {
    let host = endpoint.rsplit_once(':').map_or(endpoint, |(h, _)| h);
    WARP_PORTS.iter().map(|p| format!("{host}:{p}")).filter(|e| e != endpoint).collect()
}

pub fn civil(seconds: u64) -> String {
    let days = (seconds / 86400) as i64;
    let rest = seconds % 86400;
    let z = days + 719468;
    let era = z.div_euclid(146097);
    let doe = z - era * 146097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + if month <= 2 { 1 } else { 0 };
    format!("{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}.000Z", rest / 3600, rest / 60 % 60, rest % 60)
}

pub struct Registration {
    pub private: [u8; 32],
    pub body: String,
}

pub fn warp_request() -> Registration {
    let private = random32();
    let public = public_key(&private);
    let body = json!({
        "fcm_token": "",
        "install_id": "",
        "key": B64.encode(public),
        "locale": "en_US",
        "model": "PC",
        "tos": civil(crate::store::now()),
        "serial_number": "",
        "os_version": "16.0.0",
        "key_type": "curve25519",
        "tunnel_type": "wireguard",
    });
    Registration { private, body: body.to_string() }
}

pub fn warp_profile(private: [u8; 32], answer: &str) -> Result<Profile, String> {
    let data: Value = serde_json::from_str(answer).map_err(|_| "Cloudflare прислал непонятный ответ".to_string())?;
    let config = data.get("config").ok_or("В ответе Cloudflare нет настроек")?;
    let peer = config.pointer("/peers/0").ok_or("В ответе Cloudflare нет сервера")?;
    let public_key = peer.get("public_key").and_then(Value::as_str).ok_or("В ответе нет ключа сервера")?;
    let endpoint = peer.get("endpoint").ok_or("В ответе нет адреса сервера")?;
    let port = endpoint.pointer("/ports/0").and_then(Value::as_u64).unwrap_or(2408);
    let host = endpoint
        .get("host")
        .and_then(Value::as_str)
        .filter(|h| !h.is_empty())
        .map(String::from)
        .or_else(|| {
            endpoint.get("v4").and_then(Value::as_str).filter(|h| !h.is_empty()).map(|v4| {
                let ip = v4.rsplit_once(':').map_or(v4, |(h, _)| h);
                format!("{ip}:{port}")
            })
        })
        .ok_or("В ответе нет адреса сервера")?;
    let address = config.pointer("/interface/addresses/v4").and_then(Value::as_str).ok_or("В ответе нет адреса")?;
    let address6 = config.pointer("/interface/addresses/v6").and_then(Value::as_str).map(String::from);
    let mut reserved = [0u8; 3];
    if let Some(id) = config.get("client_id").and_then(Value::as_str) {
        if let Ok(bytes) = B64.decode(id) {
            if bytes.len() >= 3 {
                reserved.copy_from_slice(&bytes[..3]);
            }
        }
    }
    let mut alternates = warp_alternates(&host);
    if let Some(v4) = endpoint.get("v4").and_then(Value::as_str) {
        let ip = v4.rsplit_once(':').map_or(v4, |(h, _)| h);
        if !ip.is_empty() {
            alternates.extend(WARP_PORTS.iter().map(|p| format!("{ip}:{p}")));
        }
    }
    let profile = Profile {
        kind: "warp".into(),
        name: "Cloudflare WARP".into(),
        private_key: B64.encode(private),
        public_key: public_key.into(),
        preshared_key: None,
        endpoint: host,
        alternates,
        address: address.into(),
        address6,
        dns: "1.1.1.1".into(),
        mtu: 1280,
        reserved,
        keepalive: 25,
        device: data.get("id").and_then(Value::as_str).map(String::from),
        token: data.get("token").and_then(Value::as_str).map(String::from),
    };
    profile.peer()?;
    Ok(profile)
}

pub fn explain(status: u16, body: &str) -> String {
    match status {
        429 => "Cloudflare просит подождать: слишком много регистраций. Попробуй через несколько минут.".into(),
        403 | 400 => format!("Cloudflare отклонил регистрацию (код {status}). Можно вставить готовый конфиг WireGuard ниже."),
        0 => format!("Нет связи с Cloudflare: {body}"),
        _ => format!("Cloudflare ответил ошибкой {status}"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const CONF: &str = "[Interface]\nPrivateKey = yAnz5TF+lXXJte14tji3zlMNq+hd2rYUIgJBgB3fBmk=\nAddress = 10.7.0.2/32, fd00::2/128 # me\nDNS = 9.9.9.9, 1.1.1.1\nMTU = 1380\n\n[Peer]\nPublicKey = xTIBA5rboUvnH4htodjb6e697QjLERt1NAB4mZqp8Dg=\nPresharedKey = FpCyhws9cxwWoV4xELtfJvjJN+zQVRPISllRWgeopVE=\nEndpoint = vpn.example.org:51820\nAllowedIPs = 0.0.0.0/0, ::/0\nPersistentKeepalive = 15\n";

    #[test]
    fn reads_a_wireguard_config() {
        let profile = parse_conf(CONF).unwrap();
        assert_eq!(profile.kind, "custom");
        assert_eq!(profile.name, "Свой сервер vpn.example.org");
        assert_eq!((profile.address.as_str(), profile.address6.as_deref()), ("10.7.0.2", Some("fd00::2")));
        assert_eq!((profile.dns.as_str(), profile.mtu, profile.keepalive), ("9.9.9.9", 1380, 15));
        let peer = profile.peer().unwrap();
        assert_eq!(peer.endpoint, "vpn.example.org:51820");
        assert!(peer.preshared.is_some());
        assert_eq!(peer.mtu, 1380);
    }

    #[test]
    fn rejects_incomplete_configs() {
        assert!(parse_conf("hello").unwrap_err().contains("PrivateKey"));
        let no_endpoint = CONF.replace("Endpoint = vpn.example.org:51820\n", "");
        assert!(parse_conf(&no_endpoint).unwrap_err().contains("Endpoint"));
        let bad_key = CONF.replace("xTIBA5rboUvnH4htodjb6e697QjLERt1NAB4mZqp8Dg=", "short");
        assert!(parse_conf(&bad_key).is_err());
    }

    #[test]
    fn spots_a_warp_config() {
        let warp = CONF
            .replace("xTIBA5rboUvnH4htodjb6e697QjLERt1NAB4mZqp8Dg=", "bmXOC+F1FxEMF9dyiK2H5/1SUtzH0JuVo51h2wPfgyo=")
            .replace("vpn.example.org:51820", "engage.cloudflareclient.com:2408");
        let profile = parse_conf(&warp).unwrap();
        assert_eq!(profile.kind, "warp");
        assert_eq!(profile.alternates, ["engage.cloudflareclient.com:500", "engage.cloudflareclient.com:1701", "engage.cloudflareclient.com:4500"]);
    }

    #[test]
    fn builds_a_profile_from_cloudflare_answer() {
        let answer = r#"{"id":"dev-1","token":"tok","account":{},"config":{"client_id":"AQID","interface":{"addresses":{"v4":"172.16.0.2","v6":"2606:4700:110:8a36::2"}},"peers":[{"public_key":"bmXOC+F1FxEMF9dyiK2H5/1SUtzH0JuVo51h2wPfgyo=","endpoint":{"v4":"162.159.192.1:0","v6":"[2606:4700:d0::a29f:c001]:0","host":"engage.cloudflareclient.com:2408","ports":[2408,500]}}],"services":{"http_proxy":"x"}}}"#;
        let profile = warp_profile([5; 32], answer).unwrap();
        assert_eq!(profile.reserved, [1, 2, 3]);
        assert_eq!(profile.endpoint, "engage.cloudflareclient.com:2408");
        assert!(profile.alternates.contains(&"162.159.192.1:500".to_string()));
        assert_eq!(profile.device.as_deref(), Some("dev-1"));
        let peer = profile.peer().unwrap();
        assert_eq!(peer.address, Ipv4Addr::new(172, 16, 0, 2));
        assert_eq!(peer.mtu, 1280);
        let without_host = answer.replace(r#","host":"engage.cloudflareclient.com:2408""#, "");
        assert_eq!(warp_profile([5; 32], &without_host).unwrap().endpoint, "162.159.192.1:2408");
        assert!(warp_profile([5; 32], "{}").is_err());
    }

    #[test]
    fn request_has_a_fresh_key_and_time() {
        let one = warp_request();
        let two = warp_request();
        assert_ne!(one.private, two.private);
        let body: Value = serde_json::from_str(&one.body).unwrap();
        assert_eq!(B64.decode(body["key"].as_str().unwrap()).unwrap(), public_key(&one.private));
        assert_eq!(body["tunnel_type"], "wireguard");
        assert_eq!(civil(0), "1970-01-01T00:00:00.000Z");
        assert_eq!(civil(1797445277), "2026-12-16T18:21:17.000Z");
        assert_eq!(civil(951782400), "2000-02-29T00:00:00.000Z");
    }
}
