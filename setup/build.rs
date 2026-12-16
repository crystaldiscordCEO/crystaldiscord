fn main() {
    println!("cargo:rerun-if-changed=setup.rc");
    println!("cargo:rerun-if-changed=setup.manifest");
    println!("cargo:rerun-if-changed=payload/crystal.exe");
    println!("cargo:rerun-if-changed=payload/WebView2Loader.dll");
    let _ = embed_resource::compile("setup.rc", embed_resource::NONE);
}
