#![windows_subsystem = "windows"]

mod address;
mod app;
mod bundle;
mod extensions;
mod import;
mod keys;
mod page;
mod shield;
mod socks;
mod store;
mod system;
mod tabs;
mod tunnel;
mod update;
mod vpn;
#[cfg(windows)]
mod win;

fn main() {
    let mut args: Vec<String> = std::env::args().skip(1).collect();
    let boot = args.iter().any(|a| a == "--startup");
    let private = args.iter().any(|a| a == "--incognito");
    args.retain(|a| a != "--startup" && a != "--incognito");
    let restarted = args.first().is_some_and(|a| a == "--after");
    if restarted {
        if let Some(pid) = args.get(1).and_then(|p| p.parse().ok()) {
            system::wait_for(pid);
        }
        args.drain(..args.len().min(2));
    }
    #[cfg(windows)]
    if args.first().is_some_and(|a| a == "--register") {
        win::register_browser();
        return;
    }
    if args.first().is_some_and(|a| a == "--build-filters") {
        let dir = args.get(1).map_or_else(system::data_dir, Into::into);
        std::process::exit(if shield::build(&dir, args.iter().any(|a| a == "--cookies")) { 0 } else { 1 });
    }
    app::run(args.into_iter().next(), restarted, boot, private);
}
