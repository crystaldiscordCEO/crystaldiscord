fn main() {
    println!("cargo:rerun-if-changed=assets/crystal.rc");
    println!("cargo:rerun-if-changed=assets/icon.ico");
    println!("cargo:rerun-if-changed=Cargo.toml");
    println!("cargo:rerun-if-changed=assets/crystal-shield.zip");
    let output = std::path::PathBuf::from(std::env::var("OUT_DIR").unwrap_or_default());
    let pack = std::fs::read("assets/crystal-shield.zip").unwrap_or_default();
    if pack.is_empty() {
        println!("cargo:warning=assets/crystal-shield.zip is missing, run scripts/shield.sh to build Crystal Shield in");
    }
    let sum = pack.iter().fold(0xcbf2_9ce4_8422_2325_u64, |sum, byte| (sum ^ u64::from(*byte)).wrapping_mul(0x0100_0000_01b3));
    println!("cargo:rustc-env=CRYSTAL_SHIELD_SUM={sum:016x}");
    let _ = std::fs::write(output.join("crystal-shield.zip"), pack);
    let version = env!("CARGO_PKG_VERSION");
    let numbers = version.replace('.', ",");
    let root = std::env::var("CARGO_MANIFEST_DIR").unwrap_or_default().replace('\\', "/");
    let template = std::fs::read_to_string("assets/crystal.rc").unwrap_or_default();
    let rc = template
        .replace("\"icon.ico\"", &format!("\"{root}/assets/icon.ico\""))
        .replace("@NUMBERS@", &numbers)
        .replace("@VERSION@", version);
    let out = output.join("crystal.rc");
    if std::fs::write(&out, rc).is_ok() {
        let _ = embed_resource::compile(&out, embed_resource::NONE);
    }
}
