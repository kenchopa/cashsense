fn main() {
    // Only run Tauri's build-script (which validates capabilities +
    // generates context) when the `desktop` feature is active. The
    // `cashsense-server` binary builds with `--no-default-features
    // --features server` and would otherwise fail because the
    // capability file references `dialog:default` from the optional
    // tauri-plugin-dialog crate.
    if std::env::var_os("CARGO_FEATURE_DESKTOP").is_some() {
        tauri_build::build();
    }
}
