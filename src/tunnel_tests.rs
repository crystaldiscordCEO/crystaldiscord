use super::*;
use crate::socks::{self, Route};
use smoltcp::socket::udp;
use smoltcp::wire::IpListenEndpoint;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, Ordering};

const ECHO: Ipv4Addr = Ipv4Addr::new(10, 66, 0, 1);
const NAMES: Ipv4Addr = Ipv4Addr::new(10, 66, 0, 53);

fn answer(query: &[u8], ip: Ipv4Addr) -> Option<Vec<u8>> {
    if query.len() < 12 {
        return None;
    }
    let mut end = 12;
    while end < query.len() && query[end] != 0 {
        end += 1 + query[end] as usize;
    }
    let end = end + 5;
    if end > query.len() {
        return None;
    }
    let mut out = query[..end].to_vec();
    out[2] = 0x81;
    out[3] = 0x80;
    out[6] = 0;
    out[7] = 1;
    out[8..12].fill(0);
    out.extend_from_slice(&[0xc0, 0x0c, 0, 1, 0, 1, 0, 0, 0, 60, 0, 4]);
    out.extend_from_slice(&ip.octets());
    Some(out)
}

struct Server {
    port: u16,
    public: [u8; 32],
    stop: Arc<AtomicBool>,
}

impl Drop for Server {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
    }
}

fn server(client_public: [u8; 32]) -> Server {
    let secret = random32();
    let public = public_key(&secret);
    let udp = UdpSocket::bind("127.0.0.1:0").unwrap();
    udp.set_read_timeout(Some(Duration::from_millis(2))).unwrap();
    let port = udp.local_addr().unwrap().port();
    let stop = Arc::new(AtomicBool::new(false));
    let halt = stop.clone();
    std::thread::spawn(move || {
        let mut tunn = Tunn::new(StaticSecret::from(secret), PublicKey::from(client_public), None, None, 7, None);
        let mut pipe = Pipe { mtu: 1280, ..Default::default() };
        let mut iface = Interface::new(Config::new(HardwareAddress::Ip), &mut pipe, now());
        iface.update_ip_addrs(|a| {
            let _ = a.push(IpCidr::new(IpAddress::Ipv4(ECHO), 24));
            let _ = a.push(IpCidr::new(IpAddress::Ipv4(NAMES), 24));
        });
        let _ = iface.routes_mut().add_default_ipv4_route(Ipv4Addr::new(10, 66, 0, 254));
        let mut sockets = SocketSet::new(Vec::new());
        let mut listeners = Vec::new();
        for _ in 0..8 {
            let mut socket = tcp::Socket::new(tcp::SocketBuffer::new(vec![0; 256 * 1024]), tcp::SocketBuffer::new(vec![0; 512 * 1024]));
            socket.listen(7).unwrap();
            listeners.push(sockets.add(socket));
        }
        let mut names = udp::Socket::new(
            udp::PacketBuffer::new(vec![udp::PacketMetadata::EMPTY; 8], vec![0; 4096]),
            udp::PacketBuffer::new(vec![udp::PacketMetadata::EMPTY; 8], vec![0; 4096]),
        );
        names.bind(IpListenEndpoint { addr: Some(IpAddress::Ipv4(NAMES)), port: 53 }).unwrap();
        let names = sockets.add(names);
        let mut client: Option<SocketAddr> = None;
        let mut datagram = vec![0u8; 65536];
        let mut out = vec![0u8; 65600];
        let mut chunk = vec![0u8; 32 * 1024];
        while !halt.load(Ordering::SeqCst) {
            while let Ok((n, from)) = udp.recv_from(&mut datagram) {
                client = Some(from);
                if n > 4 {
                    datagram[1..4].fill(0);
                }
                let mut input = datagram[..n].to_vec();
                loop {
                    match tunn.decapsulate(Some(from.ip()), &input, &mut out) {
                        TunnResult::WriteToNetwork(p) => {
                            let _ = udp.send_to(p, from);
                            input.clear();
                        }
                        TunnResult::WriteToTunnelV4(p, _) => {
                            pipe.rx.push_back(p.to_vec());
                            break;
                        }
                        _ => break,
                    }
                }
                udp.set_nonblocking(true).unwrap();
            }
            udp.set_nonblocking(false).unwrap();
            if let TunnResult::WriteToNetwork(p) = tunn.update_timers(&mut out) {
                if let Some(to) = client {
                    let _ = udp.send_to(p, to);
                }
            }
            iface.poll(now(), &mut pipe, &mut sockets);
            for handle in &listeners {
                let socket = sockets.get_mut::<tcp::Socket>(*handle);
                if socket.can_recv() {
                    let room = (socket.send_capacity() - socket.send_queue()).min(chunk.len());
                    if room > 0 {
                        if let Ok(n) = socket.recv_slice(&mut chunk[..room]) {
                            let _ = socket.send_slice(&chunk[..n]);
                        }
                    }
                }
                if !socket.may_recv() && socket.state() == tcp::State::CloseWait && socket.send_queue() == 0 {
                    socket.close();
                }
                if socket.state() == tcp::State::Closed || socket.state() == tcp::State::TimeWait {
                    socket.abort();
                    let _ = socket.listen(7);
                }
            }
            let socket = sockets.get_mut::<udp::Socket>(names);
            while let Ok((n, meta)) = socket.recv_slice(&mut chunk) {
                if let Some(reply) = answer(&chunk[..n], ECHO) {
                    let _ = socket.send_slice(&reply, meta.endpoint);
                }
            }
            iface.poll(now(), &mut pipe, &mut sockets);
            while let Some(packet) = pipe.tx.pop_front() {
                if let (TunnResult::WriteToNetwork(p), Some(to)) = (tunn.encapsulate(&packet, &mut out), client) {
                    let _ = udp.send_to(p, to);
                }
            }
        }
    });
    Server { port, public, stop }
}

fn greet(stream: &mut TcpStream, target: &[u8], port: u16) -> u8 {
    stream.write_all(&[5, 1, 0]).unwrap();
    let mut hello = [0u8; 2];
    stream.read_exact(&mut hello).unwrap();
    assert_eq!(hello, [5, 0]);
    let mut ask = vec![5, 1, 0];
    ask.extend_from_slice(target);
    ask.extend_from_slice(&port.to_be_bytes());
    stream.write_all(&ask).unwrap();
    let mut answer = [0u8; 10];
    stream.read_exact(&mut answer).unwrap();
    answer[1]
}

fn name(host: &str) -> Vec<u8> {
    let mut out = vec![3, host.len() as u8];
    out.extend_from_slice(host.as_bytes());
    out
}

fn ip(addr: Ipv4Addr) -> Vec<u8> {
    let mut out = vec![1];
    out.extend_from_slice(&addr.octets());
    out
}

fn echo(stream: &mut TcpStream, data: &[u8]) -> Vec<u8> {
    let mut writer = stream.try_clone().unwrap();
    let payload = data.to_vec();
    let sender = std::thread::spawn(move || writer.write_all(&payload).unwrap());
    let mut back = vec![0u8; data.len()];
    stream.read_exact(&mut back).unwrap();
    sender.join().unwrap();
    back
}

fn relay(tunnel: Option<&Tunnel>, through: bool) -> socks::Relay {
    let route = Route::default();
    route.tunnel.store(through, Ordering::SeqCst);
    *route.engine.lock().unwrap() = tunnel.map(|t| t.control.clone());
    socks::listen(route).unwrap()
}

fn client(port: u16) -> TcpStream {
    let stream = TcpStream::connect(("127.0.0.1", port)).unwrap();
    stream.set_read_timeout(Some(Duration::from_secs(20))).unwrap();
    stream
}

#[test]
fn browser_traffic_goes_through_wireguard() {
    let private = random32();
    let server = server(public_key(&private));
    let peer = Peer {
        private,
        public: server.public,
        preshared: None,
        endpoint: "127.0.0.1:9".into(),
        alternates: vec![format!("127.0.0.1:{}", server.port)],
        address: Ipv4Addr::new(172, 16, 0, 2),
        address6: None,
        dns: IpAddr::V4(NAMES),
        mtu: 1280,
        reserved: [1, 2, 3],
        keepalive: 25,
    };
    let tunnel = start(peer, || {}).unwrap();
    let begin = Instant::now();
    while tunnel.status.lock().unwrap().state != "connected" {
        assert!(begin.elapsed() < Duration::from_secs(20), "handshake did not finish");
        std::thread::sleep(Duration::from_millis(20));
    }
    let relay = relay(Some(&tunnel), true);

    let mut by_name = client(relay.port);
    assert_eq!(greet(&mut by_name, &name("echo.crystal"), 7), 0);
    assert_eq!(echo(&mut by_name, b"hello crystal"), b"hello crystal");

    let big: Vec<u8> = (0..600_000u32).map(|i| (i * 31 % 251) as u8).collect();
    assert_eq!(echo(&mut by_name, &big), big);
    drop(by_name);

    let mut many = Vec::new();
    for i in 0..5 {
        let mut stream = client(relay.port);
        assert_eq!(greet(&mut stream, &ip(ECHO), 7), 0);
        many.push((i, stream));
    }
    for (i, stream) in &mut many {
        let text = format!("link number {i}");
        assert_eq!(echo(stream, text.as_bytes()), text.as_bytes());
    }

    let mut refused = client(relay.port);
    assert_ne!(greet(&mut refused, &ip(ECHO), 9), 0);

    let begin = Instant::now();
    loop {
        let status = tunnel.status.lock().unwrap().clone();
        if status.sent > 600_000 && status.received > 600_000 {
            break;
        }
        assert!(begin.elapsed() < Duration::from_secs(3), "{status:?}");
        std::thread::sleep(Duration::from_millis(100));
    }
}

#[test]
fn nothing_leaks_when_the_tunnel_is_down() {
    let relay = relay(None, true);
    let mut stream = client(relay.port);
    assert_eq!(greet(&mut stream, &name("example.com"), 80), 1);
}

#[test]
fn direct_mode_connects_without_the_tunnel() {
    let server = TcpListener::bind("127.0.0.1:0").unwrap();
    let port = server.local_addr().unwrap().port();
    std::thread::spawn(move || {
        for mut stream in server.incoming().flatten() {
            let mut buffer = [0u8; 1024];
            while let Ok(n) = stream.read(&mut buffer) {
                if n == 0 || stream.write_all(&buffer[..n]).is_err() {
                    break;
                }
            }
        }
    });
    let relay = relay(None, false);
    let mut stream = client(relay.port);
    assert_eq!(greet(&mut stream, &ip(Ipv4Addr::LOCALHOST), port), 0);
    assert_eq!(echo(&mut stream, b"plain"), b"plain");
}

#[test]
fn reserved_bytes_are_written() {
    let mut packet = [4u8, 0, 0, 0, 9, 9];
    stamp(&mut packet, [7, 8, 9]);
    assert_eq!(packet, [4, 7, 8, 9, 9, 9]);
    let mut plain = [4u8, 0, 0, 0, 9];
    stamp(&mut plain, [0; 3]);
    assert_eq!(plain, [4, 0, 0, 0, 9]);
}
