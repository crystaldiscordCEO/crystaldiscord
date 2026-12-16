use crate::tunnel::{Cmd, Link, Target};
use std::io::{Read, Write};
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, Shutdown, SocketAddr, TcpListener, TcpStream, ToSocketAddrs};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, Sender};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

const STACK: usize = 256 * 1024;
const OPEN_TIMEOUT: Duration = Duration::from_secs(30);

#[derive(Clone, Default)]
pub struct Route {
    pub tunnel: Arc<AtomicBool>,
    pub engine: Arc<Mutex<Option<Sender<Cmd>>>>,
}

pub struct Relay {
    pub port: u16,
    pub route: Route,
}

fn spawn(work: impl FnOnce() + Send + 'static) {
    let _ = thread::Builder::new().stack_size(STACK).spawn(work);
}

pub fn listen(route: Route) -> std::io::Result<Relay> {
    let listener = TcpListener::bind(SocketAddr::from((Ipv4Addr::LOCALHOST, 0)))?;
    let port = listener.local_addr()?.port();
    let shared = route.clone();
    thread::Builder::new().name("crystal-socks".into()).spawn(move || {
        for stream in listener.incoming().flatten() {
            let route = shared.clone();
            spawn(move || {
                let _ = serve(stream, &route);
            });
        }
    })?;
    Ok(Relay { port, route })
}

fn reply(stream: &mut TcpStream, code: u8) -> std::io::Result<()> {
    stream.write_all(&[5, code, 0, 1, 0, 0, 0, 0, 0, 0])
}

fn request(stream: &mut TcpStream) -> std::io::Result<Option<(Target, u16)>> {
    let mut head = [0u8; 2];
    stream.read_exact(&mut head)?;
    if head[0] != 5 {
        return Ok(None);
    }
    let mut methods = vec![0u8; head[1] as usize];
    stream.read_exact(&mut methods)?;
    if !methods.contains(&0) {
        stream.write_all(&[5, 0xff])?;
        return Ok(None);
    }
    stream.write_all(&[5, 0])?;
    let mut ask = [0u8; 4];
    stream.read_exact(&mut ask)?;
    if ask[0] != 5 {
        return Ok(None);
    }
    if ask[1] != 1 {
        reply(stream, 7)?;
        return Ok(None);
    }
    let target = match ask[3] {
        1 => {
            let mut ip = [0u8; 4];
            stream.read_exact(&mut ip)?;
            Target::Ip(IpAddr::V4(Ipv4Addr::from(ip)))
        }
        4 => {
            let mut ip = [0u8; 16];
            stream.read_exact(&mut ip)?;
            Target::Ip(IpAddr::V6(Ipv6Addr::from(ip)))
        }
        3 => {
            let mut len = [0u8; 1];
            stream.read_exact(&mut len)?;
            let mut name = vec![0u8; len[0] as usize];
            stream.read_exact(&mut name)?;
            match String::from_utf8(name) {
                Ok(name) if !name.is_empty() => Target::Name(name),
                _ => {
                    reply(stream, 1)?;
                    return Ok(None);
                }
            }
        }
        _ => {
            reply(stream, 8)?;
            return Ok(None);
        }
    };
    let mut port = [0u8; 2];
    stream.read_exact(&mut port)?;
    Ok(Some((target, u16::from_be_bytes(port))))
}

fn serve(mut stream: TcpStream, route: &Route) -> std::io::Result<()> {
    stream.set_nodelay(true)?;
    stream.set_read_timeout(Some(Duration::from_secs(20)))?;
    let Some((target, port)) = request(&mut stream)? else { return Ok(()) };
    stream.set_read_timeout(None)?;
    if route.tunnel.load(Ordering::SeqCst) {
        let engine = route.engine.lock().unwrap_or_else(|e| e.into_inner()).clone();
        let Some(engine) = engine else { return reply(&mut stream, 1) };
        let (answer, wait) = mpsc::channel();
        if engine.send(Cmd::Open { target, port, reply: answer }).is_err() {
            return reply(&mut stream, 1);
        }
        match wait.recv_timeout(OPEN_TIMEOUT) {
            Ok(Ok(link)) => {
                reply(&mut stream, 0)?;
                tunnel(stream, link);
                Ok(())
            }
            _ => reply(&mut stream, 4),
        }
    } else {
        let address = match &target {
            Target::Ip(ip) => Some(SocketAddr::new(*ip, port)),
            Target::Name(name) => (name.as_str(), port).to_socket_addrs().ok().and_then(|mut all| all.next()),
        };
        let Some(address) = address else { return reply(&mut stream, 4) };
        match TcpStream::connect_timeout(&address, Duration::from_secs(15)) {
            Ok(remote) => {
                reply(&mut stream, 0)?;
                let _ = remote.set_nodelay(true);
                direct(stream, remote);
                Ok(())
            }
            Err(_) => reply(&mut stream, 5),
        }
    }
}

fn copy(mut from: TcpStream, mut to: TcpStream) {
    let mut buffer = vec![0u8; 32 * 1024];
    loop {
        match from.read(&mut buffer) {
            Ok(0) | Err(_) => break,
            Ok(n) => {
                if to.write_all(&buffer[..n]).is_err() {
                    break;
                }
            }
        }
    }
    let _ = to.shutdown(Shutdown::Write);
    let _ = from.shutdown(Shutdown::Read);
}

fn direct(browser: TcpStream, remote: TcpStream) {
    let (Ok(browser2), Ok(remote2)) = (browser.try_clone(), remote.try_clone()) else { return };
    spawn(move || copy(browser2, remote2));
    copy(remote, browser);
}

fn tunnel(browser: TcpStream, link: Link) {
    let Ok(mut reader) = browser.try_clone() else { return };
    let Link { up, down, wake } = link;
    spawn(move || {
        let mut buffer = vec![0u8; 16 * 1024];
        loop {
            match reader.read(&mut buffer) {
                Ok(0) => {
                    let _ = up.send(Vec::new());
                    let _ = wake.send(Cmd::Wake);
                    break;
                }
                Ok(n) => {
                    if up.send(buffer[..n].to_vec()).is_err() {
                        break;
                    }
                    let _ = wake.send(Cmd::Wake);
                }
                Err(_) => break,
            }
        }
    });
    let mut writer = browser;
    while let Ok(chunk) = down.recv() {
        if writer.write_all(&chunk).is_err() {
            break;
        }
    }
    let _ = writer.shutdown(Shutdown::Write);
}
