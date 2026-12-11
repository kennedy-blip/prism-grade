pub mod epub;
pub mod layout;

// WASM entry points (only compiled when the `wasm` feature is enabled).
#[cfg(feature = "wasm")]
mod wasm_entry {
    use wasm_bindgen::prelude::*;

    #[wasm_bindgen(start)]
    pub fn folio_init() {
        console_error_panic_hook::set_once();
    }

    #[wasm_bindgen]
    pub fn folio_adv_checksum() -> String {
        crate::layout::adv_checksum_hex()
    }

    #[wasm_bindgen]
    pub fn folio_paginate_json(text: &str, w: f64, h: f64, font_size: f64, line_height: f64, margin: f64) -> String {
        let cfg = crate::layout::LayoutConfig {
            w,
            h,
            font_size,
            line_height,
            margin_top: margin,
            margin_right: margin,
            margin_bottom: margin,
            margin_left: margin,
        };
        let result = crate::layout::paginate(text, &cfg);
        crate::layout::result_to_json(&result)
    }

    #[wasm_bindgen]
    pub fn folio_cfi_round_trip(cfi: &str) -> String {
        match crate::epub::round_trip_cfi(cfi) {
            Ok(v) => v,
            Err(e) => format!("ERROR:{e}"),
        }
    }

    #[wasm_bindgen]
    pub fn folio_cfi_parse_json(cfi: &str) -> String {
        match crate::epub::parse_cfi(cfi) {
            Ok(v) => crate::epub::cfi_to_json(&v),
            Err(e) => format!("{{\"error\":\"{}\"}}", e.replace('"', "'")),
        }
    }
}

#[cfg(feature = "wasm")]
pub use wasm_entry::*;
