//! Všechna PDF obchodu na jednom místě (19. 12. 2026) — `GET /admin/doklady`.
//!
//! Zdroj je výpis soukromého bucketu, ne databáze: najde i doklad, na který už žádný řádek
//! neukazuje. Adresy jsou trvalé `/admin/soubory?klic=…` (přihlášení + odkaz na 5 minut).
//!
//! Právní dokumenty mají v soukromém bucketu kopii pod `legal/`; zákazníci dál stahují
//! z veřejné adresy (`public_url`), ta se nemění.

use std::{collections::HashMap, sync::Arc, time::Duration};

use axum::{
    extract::State,
    http::StatusCode,
    response::{IntoResponse, Response},
    Json,
};
use serde_json::{json, Value};

use crate::{
    checkout::{documents::sha256_hex, legal},
    store::private_files,
    AppState,
};

const SKUPINY: &[(&str, &str)] = &[
    ("pravni", "Právní dokumenty"),
    ("faktury", "Faktury a dobropisy"),
    ("objednavky", "Doklady k objednávkám"),
    ("stitky", "Štítky"),
    ("reklamace", "Reklamace"),
    ("poukazy", "Dárkové poukazy"),
    ("kurzy", "Kurzy"),
    ("ostatni", "Ostatní"),
];

fn skupina(key: &str) -> &'static str {
    let name = key.rsplit('/').next().unwrap_or(key).to_lowercase();
    match key.split('/').next().unwrap_or("") {
        "legal" => "pravni",
        "orders" => "objednavky",
        "gift-vouchers" => "poukazy",
        "courses" => "kurzy",
        _ if name.starts_with("faktura") || name.starts_with("dobropis") => "faktury",
        _ if name.starts_with("stitek") || name.starts_with("stitky") || name.starts_with("label") => "stitky",
        _ if name.starts_with("protokol") || name.starts_with("reklamace") => "reklamace",
        _ if name.starts_with("prezencni-listina") => "kurzy",
        _ => "ostatni",
    }
}

/// Jméno bez přilepeného ULID (`faktura-20260067-01KABC….pdf` → `faktura-20260067.pdf`).
fn jmeno(key: &str) -> String {
    let name = key.rsplit('/').next().unwrap_or(key);
    let Some((stem, ext)) = name.rsplit_once('.') else { return name.to_string() };
    match stem.rsplit_once('-') {
        Some((head, id)) if !head.is_empty() && id.len() == 26 && id.bytes().all(|b| b.is_ascii_alphanumeric()) => format!("{head}.{ext}"),
        _ => name.to_string(),
    }
}

fn legal_key(file: &str) -> String {
    format!("legal/{file}")
}

pub(crate) fn legal_public_url(state: &AppState, raw: &str) -> Option<String> {
    if raw.starts_with("https://") {
        return Some(raw.to_string());
    }
    let base = state.cfg.storefront_public_url.as_deref()?.trim_end_matches('/');
    raw.starts_with('/').then(|| format!("{base}{raw}"))
}

pub async fn list(State(state): State<Arc<AppState>>) -> Response {
    let (objects, truncated) = match private_files::private_list(&state.http).await {
        Ok(v) => v,
        Err(e) => {
            tracing::warn!("[doklady] {e}");
            return (StatusCode::SERVICE_UNAVAILABLE, Json(json!({ "message": format!("Seznam dokladů teď nejde načíst — {e}") }))).into_response();
        }
    };
    let mut pdfs: Vec<_> = objects.into_iter().filter(|o| o.key.to_lowercase().ends_with(".pdf")).collect();
    pdfs.sort_by(|a, b| b.modified.cmp(&a.modified));

    let ids: Vec<String> = pdfs.iter().filter_map(|o| o.key.strip_prefix("orders/")?.split('/').next().map(str::to_string)).collect();
    let cisla: HashMap<String, i32> = match sqlx::query_as::<_, (String, i32)>(r#"select id, display_id from "order" where id = any($1) and deleted_at is null"#).bind(&ids).fetch_all(&state.db).await {
        Ok(r) => r.into_iter().collect(),
        Err(e) => return crate::error::ApiError::from(e).into_response(),
    };
    let zneni: HashMap<String, (&'static str, &'static Value, bool)> =
        legal::all_versions().into_iter().filter_map(|(s, e, now)| Some((legal_key(e["pdf"]["file"].as_str()?), (s, e, now)))).collect();

    let doklady: Vec<Value> = pdfs
        .iter()
        .map(|o| {
            let mut d = json!({
                "key": o.key, "group": skupina(&o.key), "name": jmeno(&o.key), "size": o.size, "updated_at": o.modified,
                "url": private_files::private_file_url(&o.key),
            });
            if let Some(id) = o.key.strip_prefix("orders/").and_then(|k| k.split('/').next()) {
                if let Some(n) = cisla.get(id) {
                    d["order"] = json!({ "id": id, "display_id": n });
                }
            }
            if let Some((slug, e, now)) = zneni.get(&o.key) {
                d["legal"] = json!({
                    "slug": slug, "title": e["title"], "version": e["version"], "current": now,
                    "public_url": legal_public_url(&state, e["pdf"]["url"].as_str().unwrap_or("")),
                });
            }
            d
        })
        .collect();
    let skupiny: Vec<Value> = SKUPINY
        .iter()
        .map(|(k, l)| json!({ "key": k, "label": l, "count": doklady.iter().filter(|d| d["group"] == *k).count() }))
        .filter(|s| s["count"] != 0)
        .collect();
    Json(json!({ "doklady": doklady, "skupiny": skupiny, "truncated": truncated })).into_response()
}

/// Doplní do soukromého bucketu chybějící PDF právních dokumentů. Uloží jen soubor, jehož
/// otisk sedí s manifestem — nikdy nepřepisuje.
pub async fn sync_legal(state: &AppState) {
    let (mut ulozeno, mut je) = (0, 0);
    for (slug, e, _) in legal::all_versions() {
        let (Some(file), Some(sha)) = (e["pdf"]["file"].as_str(), e["pdf"]["sha256"].as_str()) else { continue };
        let r: Result<bool, String> = async {
            let key = legal_key(file);
            if private_files::private_exists(&state.http, &key).await? {
                return Ok(false);
            }
            let url = legal_public_url(state, e["pdf"]["url"].as_str().unwrap_or("")).ok_or("chybí veřejná adresa")?;
            let res = state.http.get(&url).timeout(Duration::from_secs(30)).send().await.map_err(|e| e.to_string())?;
            if !res.status().is_success() {
                return Err(format!("{url}: HTTP {}", res.status().as_u16()));
            }
            let bytes = res.bytes().await.map_err(|e| e.to_string())?.to_vec();
            if sha256_hex(&bytes) != sha {
                return Err(format!("{url}: otisk nesedí s manifestem"));
            }
            private_files::private_put(&state.http, &key, bytes, "application/pdf").await?;
            Ok(true)
        }
        .await;
        match r {
            Ok(true) => ulozeno += 1,
            Ok(false) => je += 1,
            Err(err) if err.contains("R2_PRIVATE_BUCKET") => return,
            Err(err) => tracing::warn!("[doklady] {slug} {file}: {err}"),
        }
    }
    tracing::info!("[doklady] právní PDF v soukromém úložišti: {ulozeno} nově, {je} už tam bylo");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn jmena_a_skupiny() {
        assert_eq!(jmeno("faktura-20260067-01KABCDEFGHJKMNPQRSTVWXYZ0.pdf"), "faktura-20260067.pdf");
        assert_eq!(jmeno("orders/order_1/potvrzeni.pdf"), "potvrzeni.pdf");
        assert_eq!(skupina("faktura-1.pdf"), "faktury");
        assert_eq!(skupina("Protokol-R1.pdf"), "reklamace");
        assert_eq!(skupina("legal/cookies.pdf"), "pravni");
        assert_eq!(skupina("orders/o/dilna/x.pdf"), "objednavky");
    }
}
