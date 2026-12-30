// Enumerate GDI font family names only. No font file access, process launch,
// remote request or native handle is exposed to the frontend.
#[cfg(windows)]
mod windows {
    use std::{collections::BTreeSet, ffi::c_void, ptr::null_mut};
    // LOGFONTW, per Microsoft Win32 ABI (5 LONGs, 8 BYTEs, 32 WCHARs).
    #[repr(C)]
    struct LogFontW {
        dimensions: [i32; 5],
        attributes: [u8; 8],
        face: [u16; 32],
    }
    type Hdc = *mut c_void;
    type Callback = unsafe extern "system" fn(*const LogFontW, *const c_void, u32, isize) -> i32;
    #[link(name = "gdi32")]
    extern "system" {
        fn CreateCompatibleDC(hdc: Hdc) -> Hdc;
        fn DeleteDC(hdc: Hdc) -> i32;
        fn EnumFontFamiliesExW(hdc: Hdc, font: *mut LogFontW, callback: Callback, param: isize, flags: u32) -> i32;
    }
    unsafe extern "system" fn collect(font: *const LogFontW, _: *const c_void, _: u32, param: isize) -> i32 {
        // GDI calls synchronously with a valid LOGFONTW prefix. param is
        // the address of the uniquely borrowed set for this enumeration.
        if font.is_null() || param == 0 { return 0; }
        let names = &mut *(param as *mut BTreeSet<String>);
        let face = &(*font).face;
        let end = face.iter().position(|c| *c == 0).unwrap_or(face.len());
        let name = String::from_utf16_lossy(&face[..end]);
        if !name.is_empty() && !name.starts_with('@') { names.insert(name); }
        if names.len() < 4096 { 1 } else { 0 }
    }
    pub fn list() -> Result<Vec<String>,String> {
        let mut names = BTreeSet::new();
        let mut font = LogFontW { dimensions: [0;5], attributes: [0;8], face:[0;32] };
        font.attributes[3] = 1; // lfCharSet = DEFAULT_CHARSET
        unsafe {
            let dc = CreateCompatibleDC(null_mut());
            if dc.is_null() { return Err("无法获取系统字体列表".into()); }
            EnumFontFamiliesExW(dc, &mut font, collect, &mut names as *mut _ as isize, 0);
            DeleteDC(dc);
        }
        if names.is_empty() { return Err("未枚举到系统字体".into()); }
        Ok(names.into_iter().collect())
    }
}
#[tauri::command]
pub fn list_system_fonts() -> Result<Vec<String>,String> {
    #[cfg(windows)]
    { windows::list() }
    #[cfg(not(windows))]
    { Ok(Vec::new()) }
}
#[cfg(all(test,windows))]
#[test]
fn font_enumeration_returns_names() {
    let fonts=windows::list().expect("enumerate Windows fonts");
    assert!(!fonts.is_empty());
    assert!(fonts.iter().all(|f| !f.is_empty() && !f.starts_with('@')));
}
