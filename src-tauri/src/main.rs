#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
fn main() {
    if let Some(code)=zread_lib::updater::handle_update_args(){std::process::exit(code)}
    zread_lib::run();
}
