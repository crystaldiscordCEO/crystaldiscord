#![windows_subsystem = "windows"]

mod address;
mod app;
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
#[cfg(windows)]
mod win;

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.first().is_some_and(|a| a == "--build-filters") {
        let dir = args.get(1).map_or_else(system::data_dir, Into::into);
        std::process::exit(if shield::build(&dir) { 0 } else { 1 });
    }
    app::run(args.into_iter().next());
}
