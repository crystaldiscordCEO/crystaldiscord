fn main() {
    println!("cargo:rerun-if-changed=assets/crystal.rc");
    println!("cargo:rerun-if-changed=assets/icon.ico");
    println!("cargo:rerun-if-changed=Cargo.toml");
    let version = env!("CARGO_PKG_VERSION");
    let numbers = version.replace('.', ",");
    let root = std::env::var("CARGO_MANIFEST_DIR").unwrap_or_default().replace('\\', "/");
    let template = std::fs::read_to_string("assets/crystal.rc").unwrap_or_default();
    let rc = template
        .replace("\"icon.ico\"", &format!("\"{root}/assets/icon.ico\""))
        .replace("@NUMBERS@", &numbers)
        .replace("@VERSION@", version);
    let out = std::path::PathBuf::from(std::env::var("OUT_DIR").unwrap_or_default()).join("crystal.rc");
    if std::fs::write(&out, rc).is_ok() {
        let _ = embed_resource::compile(&out, embed_resource::NONE);
    }
}
