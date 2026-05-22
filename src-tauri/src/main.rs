// Prevents additional console window on Windows in release.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[cfg(feature = "desktop")]
fn main() {
    cashsense_lib::run();
}

// When the `desktop` feature is off (e.g. inside the Docker server
// build) this binary isn't useful — the `cashsense-server` bin is the
// entry point instead. We still need a `main` so `cargo build` of the
// default `cashsense` bin doesn't fail; this stub points the user at
// the right binary.
#[cfg(not(feature = "desktop"))]
fn main() {
    eprintln!(
        "The `cashsense` binary is the desktop entry point and requires the \
         `desktop` cargo feature. Build with the default feature set, or \
         use the `cashsense-server` binary for the HTTP / Docker path."
    );
    std::process::exit(1);
}
