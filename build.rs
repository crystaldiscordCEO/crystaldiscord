fn main() {
    println!("cargo:rerun-if-changed=assets/crystal.rc");
    println!("cargo:rerun-if-changed=assets/icon.ico");
    let _ = embed_resource::compile("assets/crystal.rc", embed_resource::NONE);
}
