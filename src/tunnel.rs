use boringtun::noise::errors::WireGuardError;
use boringtun::noise::{Tunn, TunnResult};
use boringtun::x25519::{PublicKey, StaticSecret};
use serde::Serialize;
use smoltcp::iface::{Config, Interface, SocketHandle, SocketSet};
use smoltcp::phy::{self, Device, DeviceCapabilities, Medium};
use smoltcp::socket::{dns, tcp};
use smoltcp::time::{Duration as SmolDuration, Instant as SmolInstant};
use smoltcp::wire::{DnsQueryType, HardwareAddress, IpAddress, IpCidr, IpEndpoint};
use std::collections::{HashMap, VecDeque};
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr, ToSocketAddrs, UdpSocket};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender, SyncSender, TryRecvError, TrySendError};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

const RX_BUFFER: usize = 256 * 1024;
const TX_BUFFER: usize = 64 * 1024;
const CHUNK: usize = 32 * 1024;
const QUEUE: usize = 16;
const CONNECT_TIMEOUT: Duration = Duration::from_secs(20);
const DNS_TTL: Duration = Duration::from_secs(300);
const ALIVE: Duration = Duration::from_secs(180);

#[derive(Clone, Debug, PartialEq)]
pub struct Peer {
    pub private: [u8; 32],
    pub public: [u8; 32],
    pub preshared: Option<[u8; 32]>,
    pub endpoint: String,
    pub alternates: Vec<String>,
    pub address: Ipv4Addr,
    pub address6: Option<Ipv6Addr>,
    pub dns: IpAddr,
    pub mtu: usize,
    pub reserved: [u8; 3],
    pub keepalive: u16,
}

#[derive(Clone, Debug)]
pub enum Target {
    Ip(IpAddr),
    Name(String),
}

pub struct Link {
    pub up: SyncSender<Vec<u8>>,
    pub down: Receiver<Vec<u8>>,
    pub wake: Sender<Cmd>,
}

pub enum Cmd {
    Open { target: Target, port: u16, reply: Sender<Result<Link, String>> },
    Wake,
    Stop,
}

#[derive(Clone, Debug, Default, Serialize, PartialEq)]
pub struct Status {
    pub state: &'static str,
    pub text: String,
    pub sent: u64,
    pub received: u64,
    pub links: usize,
}

pub struct Tunnel {
    pub control: Sender<Cmd>,
    pub status: Arc<Mutex<Status>>,
}

impl Drop for Tunnel {
    fn drop(&mut self) {
        let _ = self.control.send(Cmd::Stop);
    }
}

#[derive(Default)]
struct Pipe {
    rx: VecDeque<Vec<u8>>,
    tx: VecDeque<Vec<u8>>,
    mtu: usize,
}

struct Rx(Vec<u8>);
struct Tx<'a>(&'a mut VecDeque<Vec<u8>>);

impl phy::RxToken for Rx {
    fn consume<R, F: FnOnce(&[u8]) -> R>(self, f: F) -> R {
        f(&self.0)
    }
}

impl phy::TxToken for Tx<'_> {
    fn consume<R, F: FnOnce(&mut [u8]) -> R>(self, len: usize, f: F) -> R {
        let mut packet = vec![0; len];
        let result = f(&mut packet);
        self.0.push_back(packet);
        result
    }
}

impl Device for Pipe {
    type RxToken<'a> = Rx;
    type TxToken<'a> = Tx<'a>;

    fn receive(&mut self, _: SmolInstant) -> Option<(Rx, Tx<'_>)> {
        let packet = self.rx.pop_front()?;
        Some((Rx(packet), Tx(&mut self.tx)))
    }

    fn transmit(&mut self, _: SmolInstant) -> Option<Tx<'_>> {
        Some(Tx(&mut self.tx))
    }

    fn capabilities(&self) -> DeviceCapabilities {
        let mut caps = DeviceCapabilities::default();
        caps.medium = Medium::Ip;
        caps.max_transmission_unit = self.mtu;
        caps
    }
}

enum Phase {
    Resolving(dns::QueryHandle, String),
    Waiting(String),
    Connecting,
    Open,
}

struct Conn {
    handle: SocketHandle,
    phase: Phase,
    port: u16,
    started: Instant,
    reply: Option<Sender<Result<Link, String>>>,
    up: Option<Receiver<Vec<u8>>>,
    up_tx: Option<SyncSender<Vec<u8>>>,
    down: Option<SyncSender<Vec<u8>>>,
    down_rx: Option<Receiver<Vec<u8>>>,
    pending: Vec<u8>,
    at: usize,
    pending_down: Option<Vec<u8>>,
    eof: bool,
    finished: bool,
    dead: bool,
}

impl Conn {
    fn fail(&mut self, text: &str) {
        if let Some(reply) = self.reply.take() {
            let _ = reply.send(Err(text.to_string()));
        }
        self.dead = true;
    }
}

fn now() -> SmolInstant {
    SmolInstant::now()
}

fn stamp(packet: &mut [u8], reserved: [u8; 3]) {
    if packet.len() > 4 && reserved != [0; 3] {
        packet[1..4].copy_from_slice(&reserved);
    }
}

pub fn resolve(endpoint: &str) -> Result<SocketAddr, String> {
    let found: Vec<SocketAddr> = endpoint.to_socket_addrs().map_err(|_| format!("Сервер VPN {endpoint} не найден"))?.collect();
    found
        .iter()
        .find(|a| a.is_ipv4())
        .or(found.first())
        .copied()
        .ok_or_else(|| format!("Сервер VPN {endpoint} не найден"))
}

struct Engine {
    peer: Peer,
    tunn: Tunn,
    udp: UdpSocket,
    pipe: Pipe,
    iface: Interface,
    sockets: SocketSet<'static>,
    dns: SocketHandle,
    conns: Vec<Conn>,
    cache: HashMap<String, (IpAddress, Instant)>,
    next_port: u16,
    wake: Sender<Cmd>,
    status: Arc<Mutex<Status>>,
    notify: Box<dyn Fn() + Send>,
    sent: u64,
    received: u64,
    buffer: Vec<u8>,
    datagram: Vec<u8>,
    last_timer: Instant,
    last_status: Instant,
    last_handshake_try: Instant,
    endpoints: Vec<String>,
    current: usize,
    since: Instant,
    reached: bool,
}

impl Engine {
    fn rotate(&mut self) {
        if self.reached || self.endpoints.len() < 2 || self.since.elapsed() < Duration::from_secs(8) {
            return;
        }
        self.since = Instant::now();
        for _ in 0..self.endpoints.len() {
            self.current = (self.current + 1) % self.endpoints.len();
            let Ok(address) = resolve(&self.endpoints[self.current]) else { continue };
            let local = self.udp.local_addr().map(|a| a.is_ipv4()).unwrap_or(true);
            if address.is_ipv4() == local && self.udp.connect(address).is_ok() {
                self.handshake();
                return;
            }
        }
    }

    fn send(&mut self, len: usize) {
        let mut packet = self.buffer[..len].to_vec();
        stamp(&mut packet, self.peer.reserved);
        if self.udp.send(&packet).is_ok() {
            self.sent += packet.len() as u64;
        }
    }

    fn handshake(&mut self) {
        self.last_handshake_try = Instant::now();
        let len = match self.tunn.format_handshake_initiation(&mut self.buffer, true) {
            TunnResult::WriteToNetwork(p) => p.len(),
            _ => 0,
        };
        if len > 0 {
            self.send(len);
        }
    }

    fn ingress(&mut self) -> bool {
        let mut busy = false;
        for _ in 0..256 {
            let n = match self.udp.recv(&mut self.datagram) {
                Ok(n) => n,
                Err(_) => break,
            };
            busy = true;
            self.received += n as u64;
            if n > 4 {
                self.datagram[1..4].fill(0);
            }
            let datagram = self.datagram[..n].to_vec();
            let mut first = true;
            loop {
                let input: &[u8] = if first { &datagram } else { &[] };
                first = false;
                let (kind, len) = match self.tunn.decapsulate(None, input, &mut self.buffer) {
                    TunnResult::WriteToNetwork(p) => (1, p.len()),
                    TunnResult::WriteToTunnelV4(p, _) | TunnResult::WriteToTunnelV6(p, _) => (2, p.len()),
                    _ => (0, 0),
                };
                match kind {
                    1 => self.send(len),
                    2 => {
                        self.pipe.rx.push_back(self.buffer[..len].to_vec());
                        break;
                    }
                    _ => break,
                }
            }
        }
        busy
    }

    fn egress(&mut self) -> bool {
        let mut busy = false;
        while let Some(packet) = self.pipe.tx.pop_front() {
            busy = true;
            let len = match self.tunn.encapsulate(&packet, &mut self.buffer) {
                TunnResult::WriteToNetwork(p) => p.len(),
                _ => 0,
            };
            if len > 0 {
                self.send(len);
            }
        }
        busy
    }

    fn timers(&mut self) {
        if self.last_timer.elapsed() < Duration::from_millis(100) {
            return;
        }
        self.last_timer = Instant::now();
        let (kind, len) = match self.tunn.update_timers(&mut self.buffer) {
            TunnResult::WriteToNetwork(p) => (1, p.len()),
            TunnResult::Err(WireGuardError::ConnectionExpired) => (2, 0),
            _ => (0, 0),
        };
        match kind {
            1 => self.send(len),
            2 if self.last_handshake_try.elapsed() > Duration::from_secs(10) => self.handshake(),
            _ => {}
        }
        if self.tunn.time_since_last_handshake().is_none() && self.last_handshake_try.elapsed() > Duration::from_secs(10) {
            self.handshake();
        }
    }

    fn connected(&mut self) -> bool {
        let alive = self.tunn.time_since_last_handshake().is_some_and(|d| d < ALIVE);
        self.reached |= alive;
        alive
    }

    fn report(&mut self, force: bool) {
        if !force && self.last_status.elapsed() < Duration::from_millis(700) {
            return;
        }
        self.last_status = Instant::now();
        let (state, text) = if self.connected() {
            ("connected", "Подключено".to_string())
        } else if self.current > 0 {
            ("connecting", "Сервер молчит, пробую другой порт".to_string())
        } else {
            ("connecting", "Подключаюсь к серверу".to_string())
        };
        let next = Status { state, text, sent: self.sent, received: self.received, links: self.conns.len() };
        let changed = {
            let mut status = self.status.lock().unwrap_or_else(|e| e.into_inner());
            let changed = status.state != next.state;
            *status = next;
            changed
        };
        if changed {
            (self.notify)();
        }
    }

    fn port(&mut self) -> u16 {
        self.next_port = if self.next_port >= 60999 { 40000 } else { self.next_port + 1 };
        self.next_port
    }

    fn open(&mut self, target: Target, port: u16, reply: Sender<Result<Link, String>>) {
        let socket = tcp::Socket::new(tcp::SocketBuffer::new(vec![0; RX_BUFFER]), tcp::SocketBuffer::new(vec![0; TX_BUFFER]));
        let handle = self.sockets.add(socket);
        let (up_tx, up) = mpsc::sync_channel(QUEUE);
        let (down, down_rx) = mpsc::sync_channel(QUEUE);
        let mut conn = Conn {
            handle,
            phase: Phase::Connecting,
            port,
            started: Instant::now(),
            reply: Some(reply),
            up: Some(up),
            up_tx: Some(up_tx),
            down: Some(down),
            down_rx: Some(down_rx),
            pending: Vec::new(),
            at: 0,
            pending_down: None,
            eof: false,
            finished: false,
            dead: false,
        };
        match target {
            Target::Ip(ip) => self.connect(&mut conn, IpAddress::from(ip)),
            Target::Name(name) => {
                let name = name.trim_end_matches('.').to_lowercase();
                if let Ok(ip) = name.parse::<IpAddr>() {
                    self.connect(&mut conn, IpAddress::from(ip));
                } else if let Some((ip, _)) = self.cache.get(&name).filter(|(_, at)| at.elapsed() < DNS_TTL) {
                    let ip = *ip;
                    self.connect(&mut conn, ip);
                } else {
                    conn.phase = Phase::Waiting(name);
                    self.query(&mut conn);
                }
            }
        }
        self.conns.push(conn);
    }

    fn query(&mut self, conn: &mut Conn) {
        let Phase::Waiting(name) = &conn.phase else { return };
        let name = name.clone();
        let socket = self.sockets.get_mut::<dns::Socket>(self.dns);
        match socket.start_query(self.iface.context(), &name, DnsQueryType::A) {
            Ok(query) => conn.phase = Phase::Resolving(query, name),
            Err(dns::StartQueryError::NoFreeSlot) => {}
            Err(_) => conn.fail("Неверное имя сайта"),
        }
    }

    fn connect(&mut self, conn: &mut Conn, ip: IpAddress) {
        let local = self.port();
        let socket = self.sockets.get_mut::<tcp::Socket>(conn.handle);
        socket.set_nagle_enabled(false);
        socket.set_keep_alive(Some(SmolDuration::from_secs(30)));
        match socket.connect(self.iface.context(), IpEndpoint::new(ip, conn.port), local) {
            Ok(()) => conn.phase = Phase::Connecting,
            Err(_) => conn.fail("Адрес недоступен через VPN"),
        }
    }

    fn bridge(&mut self) -> bool {
        let mut busy = false;
        let mut conns = std::mem::take(&mut self.conns);
        for conn in &mut conns {
            if conn.dead {
                continue;
            }
            if let Phase::Waiting(_) = conn.phase {
                self.query(conn);
            }
            if let Phase::Resolving(query, name) = &conn.phase {
                let (query, name) = (*query, name.clone());
                let result = self.sockets.get_mut::<dns::Socket>(self.dns).get_query_result(query);
                match result {
                    Ok(found) => match found.first() {
                        Some(ip) => {
                            self.cache.insert(name, (*ip, Instant::now()));
                            self.connect(conn, *ip);
                        }
                        None => conn.fail("Сайт не найден"),
                    },
                    Err(dns::GetQueryResultError::Pending) => {}
                    Err(dns::GetQueryResultError::Failed) => conn.fail("Сайт не найден"),
                }
            }
            if conn.dead {
                continue;
            }
            if !matches!(conn.phase, Phase::Open) && conn.started.elapsed() > CONNECT_TIMEOUT {
                if let Phase::Resolving(query, _) = conn.phase {
                    self.sockets.get_mut::<dns::Socket>(self.dns).cancel_query(query);
                }
                self.sockets.get_mut::<tcp::Socket>(conn.handle).abort();
                conn.fail("Сайт не ответил через VPN");
                continue;
            }
            let socket = self.sockets.get_mut::<tcp::Socket>(conn.handle);
            if let Phase::Connecting = conn.phase {
                match socket.state() {
                    tcp::State::Established | tcp::State::CloseWait => {
                        conn.phase = Phase::Open;
                        if let (Some(reply), Some(up), Some(down)) = (conn.reply.take(), conn.up_tx.take(), conn.down_rx.take()) {
                            let _ = reply.send(Ok(Link { up, down, wake: self.wake.clone() }));
                        }
                    }
                    tcp::State::Closed if conn.started.elapsed() > Duration::from_millis(50) => {
                        conn.fail("Сайт отклонил соединение");
                        continue;
                    }
                    _ => continue,
                }
            }
            if !matches!(conn.phase, Phase::Open) {
                continue;
            }
            loop {
                if conn.at >= conn.pending.len() && !conn.eof {
                    match conn.up.as_ref().map(|r| r.try_recv()) {
                        Some(Ok(data)) if data.is_empty() => conn.eof = true,
                        Some(Ok(data)) => {
                            conn.pending = data;
                            conn.at = 0;
                        }
                        Some(Err(TryRecvError::Empty)) | None => break,
                        Some(Err(TryRecvError::Disconnected)) => {
                            socket.abort();
                            conn.dead = true;
                            break;
                        }
                    }
                }
                if conn.at >= conn.pending.len() || !socket.can_send() {
                    break;
                }
                match socket.send_slice(&conn.pending[conn.at..]) {
                    Ok(0) | Err(_) => break,
                    Ok(n) => {
                        conn.at += n;
                        busy = true;
                    }
                }
            }
            if conn.dead {
                continue;
            }
            if conn.eof && conn.at >= conn.pending.len() && !conn.finished {
                socket.close();
                conn.finished = true;
            }
            loop {
                let Some(down) = conn.down.as_ref() else { break };
                let chunk = match conn.pending_down.take() {
                    Some(chunk) => chunk,
                    None if socket.can_recv() => {
                        let mut chunk = vec![0; CHUNK];
                        match socket.recv_slice(&mut chunk) {
                            Ok(n) if n > 0 => {
                                chunk.truncate(n);
                                busy = true;
                                chunk
                            }
                            _ => break,
                        }
                    }
                    None => break,
                };
                match down.try_send(chunk) {
                    Ok(()) => {}
                    Err(TrySendError::Full(chunk)) => {
                        conn.pending_down = Some(chunk);
                        break;
                    }
                    Err(TrySendError::Disconnected(_)) => {
                        socket.abort();
                        conn.dead = true;
                        break;
                    }
                }
            }
            if conn.pending_down.is_none() && !socket.may_recv() && !socket.can_recv() {
                conn.down = None;
            }
            if matches!(socket.state(), tcp::State::Closed | tcp::State::TimeWait) && conn.pending_down.is_none() {
                conn.dead = true;
            }
        }
        for conn in conns.iter().filter(|c| c.dead) {
            let socket = self.sockets.get_mut::<tcp::Socket>(conn.handle);
            if socket.is_open() {
                socket.abort();
            }
        }
        let (dead, live): (Vec<Conn>, Vec<Conn>) = conns.into_iter().partition(|c| c.dead && !self.sockets.get::<tcp::Socket>(c.handle).is_active());
        for conn in dead {
            self.sockets.remove(conn.handle);
        }
        self.conns = live;
        busy
    }

    fn run(mut self, control: Receiver<Cmd>) {
        self.handshake();
        self.report(true);
        let mut queued: VecDeque<Cmd> = VecDeque::new();
        loop {
            let mut busy = false;
            loop {
                let cmd = match queued.pop_front() {
                    Some(cmd) => cmd,
                    None => match control.try_recv() {
                        Ok(cmd) => cmd,
                        Err(TryRecvError::Empty) => break,
                        Err(TryRecvError::Disconnected) => return,
                    },
                };
                match cmd {
                    Cmd::Open { target, port, reply } => {
                        busy = true;
                        self.open(target, port, reply);
                    }
                    Cmd::Wake => {}
                    Cmd::Stop => return,
                }
            }
            busy |= self.ingress();
            self.timers();
            self.rotate();
            for _ in 0..4 {
                self.iface.poll(now(), &mut self.pipe, &mut self.sockets);
                let moved = self.bridge();
                self.iface.poll(now(), &mut self.pipe, &mut self.sockets);
                let sent = self.egress();
                busy |= moved || sent;
                if !moved && !sent {
                    break;
                }
            }
            self.report(false);
            if !busy {
                let delay = self.iface.poll_delay(now(), &self.sockets).map(|d| Duration::from_micros(d.total_micros()));
                let cap = if self.conns.is_empty() { Duration::from_millis(50) } else { Duration::from_millis(3) };
                let wait = delay.map_or(cap, |d| d.min(cap));
                match control.recv_timeout(wait) {
                    Ok(cmd) => queued.push_back(cmd),
                    Err(RecvTimeoutError::Timeout) => {}
                    Err(RecvTimeoutError::Disconnected) => return,
                }
            }
        }
    }
}

pub fn start(peer: Peer, notify: impl Fn() + Send + 'static) -> Result<Tunnel, String> {
    let endpoint = resolve(&peer.endpoint)?;
    let bind: SocketAddr = if endpoint.is_ipv4() { "0.0.0.0:0".parse().unwrap() } else { "[::]:0".parse().unwrap() };
    let udp = UdpSocket::bind(bind).map_err(|e| format!("Не получилось открыть сеть: {e}"))?;
    udp.connect(endpoint).map_err(|e| format!("Сервер VPN недоступен: {e}"))?;
    udp.set_nonblocking(true).map_err(|e| e.to_string())?;
    let tunn = Tunn::new(
        StaticSecret::from(peer.private),
        PublicKey::from(peer.public),
        peer.preshared,
        Some(peer.keepalive.max(1)),
        rand_index(),
        None,
    );
    let mut pipe = Pipe { mtu: peer.mtu.clamp(576, 1500), ..Default::default() };
    let mut config = Config::new(HardwareAddress::Ip);
    config.random_seed = rand_index() as u64 ^ ((rand_index() as u64) << 32);
    let mut iface = Interface::new(config, &mut pipe, now());
    iface.update_ip_addrs(|addrs| {
        let _ = addrs.push(IpCidr::new(IpAddress::Ipv4(peer.address), 32));
        if let Some(v6) = peer.address6 {
            let _ = addrs.push(IpCidr::new(IpAddress::Ipv6(v6), 128));
        }
    });
    let _ = iface.routes_mut().add_default_ipv4_route(Ipv4Addr::new(10, 255, 255, 254));
    if peer.address6.is_some() {
        let _ = iface.routes_mut().add_default_ipv6_route(Ipv6Addr::new(0xfd00, 0, 0, 0, 0, 0, 0, 1));
    }
    let mut sockets = SocketSet::new(Vec::new());
    let dns = sockets.add(dns::Socket::new(&[IpAddress::from(peer.dns)], (0..24).map(|_| None).collect::<Vec<_>>()));
    let (control, receiver) = mpsc::channel();
    let status = Arc::new(Mutex::new(Status { state: "connecting", text: "Подключаюсь к серверу".into(), ..Default::default() }));
    let mut endpoints = vec![peer.endpoint.clone()];
    endpoints.extend(peer.alternates.iter().filter(|e| **e != peer.endpoint).cloned());
    let engine = Engine {
        endpoints,
        current: 0,
        since: Instant::now(),
        reached: false,
        peer,
        tunn,
        udp,
        pipe,
        iface,
        sockets,
        dns,
        conns: Vec::new(),
        cache: HashMap::new(),
        next_port: 40000 + (rand_index() % 20000) as u16,
        wake: control.clone(),
        status: status.clone(),
        notify: Box::new(notify),
        sent: 0,
        received: 0,
        buffer: vec![0; 65536 + 64],
        datagram: vec![0; 65536],
        last_timer: Instant::now(),
        last_status: Instant::now(),
        last_handshake_try: Instant::now(),
    };
    std::thread::Builder::new()
        .name("crystal-vpn".into())
        .spawn(move || engine.run(receiver))
        .map_err(|e| e.to_string())?;
    Ok(Tunnel { control, status })
}

pub fn random32() -> [u8; 32] {
    let mut bytes = [0u8; 32];
    getrandom::getrandom(&mut bytes).expect("system random source");
    bytes
}

fn rand_index() -> u32 {
    let mut bytes = [0u8; 4];
    let _ = getrandom::getrandom(&mut bytes);
    u32::from_le_bytes(bytes)
}

pub fn public_key(private: &[u8; 32]) -> [u8; 32] {
    PublicKey::from(&StaticSecret::from(*private)).to_bytes()
}

#[cfg(test)]
#[path = "tunnel_tests.rs"]
mod tests;
