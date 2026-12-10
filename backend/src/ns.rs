//! Jmenný prostor dat obchodu v databázi: popisy ceníků (sleva u výrobku, výprodej),
//! klíč držení kusu v košíku v metadatech skladu a identifikátory věrnostních kódů.
//!
//! Šablona píše `shop`, Keramická zahrada má v datech od začátku `kz`
//! (`kz:product-sale:…`, `kz:vyprodej:{…}`, `kz_cart_hold`, `kz-kod-…`). Bez shody by
//! Rust nad jejími daty slevy, výprodeje, držené kusy ani vydané kódy nepoznal —
//! proto `SHOP_DATA_NS=kz` (10. 12. 2026, test KZ na kopii produkční DB).
//! Jen písmena a číslice; cokoli jiného = výchozí `shop`.

use std::sync::OnceLock;

fn leak(s: String) -> &'static str {
    Box::leak(s.into_boxed_str())
}

/// `shop` nebo hodnota `SHOP_DATA_NS`.
pub fn ns() -> &'static str {
    static NS: OnceLock<&'static str> = OnceLock::new();
    NS.get_or_init(|| {
        let v = std::env::var("SHOP_DATA_NS").unwrap_or_default();
        let v = v.trim();
        if !v.is_empty() && v.chars().all(|c| c.is_ascii_alphanumeric()) {
            leak(v.to_string())
        } else {
            "shop"
        }
    })
}

/// `<ns>:product-sale:` — popis ceníku slevy u výrobku.
pub fn product_sale_prefix() -> &'static str {
    static P: OnceLock<&'static str> = OnceLock::new();
    P.get_or_init(|| leak(format!("{}:product-sale:", ns())))
}

/// `<ns>:vyprodej:` — popis ceníku výprodeje.
pub fn vyprodej_prefix() -> &'static str {
    static P: OnceLock<&'static str> = OnceLock::new();
    P.get_or_init(|| leak(format!("{}:vyprodej:", ns())))
}

/// `<ns>_cart_hold` — klíč v metadatech skladové položky (poškozený kus drží košík).
pub fn cart_hold_key() -> &'static str {
    static P: OnceLock<&'static str> = OnceLock::new();
    P.get_or_init(|| leak(format!("{}_cart_hold", ns())))
}

/// `<ns>-kod-` — začátek identifikátoru kampaně věrnostního kódu.
pub fn loyalty_prefix() -> &'static str {
    static P: OnceLock<&'static str> = OnceLock::new();
    P.get_or_init(|| leak(format!("{}-kod-", ns())))
}

#[cfg(test)]
mod tests {
    #[test]
    fn vychozi_shop() {
        // Testy běží bez SHOP_DATA_NS — šablonové hodnoty.
        if std::env::var("SHOP_DATA_NS").is_err() {
            assert_eq!(super::product_sale_prefix(), "shop:product-sale:");
            assert_eq!(super::vyprodej_prefix(), "shop:vyprodej:");
            assert_eq!(super::cart_hold_key(), "shop_cart_hold");
            assert_eq!(super::loyalty_prefix(), "shop-kod-");
        }
    }
}

/// Soubor obchodu z `SHOP_ASSETS_DIR` (výchozí texty, manifest právních dokumentů), jinak
/// `compiled` — kopie šablony přeložená do binárky. Keramická zahrada má vlastní znění
/// textů a vlastní verze dokumentů; bez toho by Rust nad jejími daty vracel šablonové
/// výchozí texty a v e-mailech odkazoval na šablonové verze podmínek.
pub fn asset(name: &str, compiled: &'static str) -> String {
    if let Ok(dir) = std::env::var("SHOP_ASSETS_DIR") {
        let dir = dir.trim();
        if !dir.is_empty() {
            let path = std::path::Path::new(dir).join(name);
            match std::fs::read_to_string(&path) {
                Ok(s) => {
                    tracing::info!("[obchod] {name} z {}", path.display());
                    return s;
                }
                Err(e) => tracing::warn!("[obchod] {name} nejde přečíst z {}: {e} — beru šablonu", path.display()),
            }
        }
    }
    compiled.to_string()
}
