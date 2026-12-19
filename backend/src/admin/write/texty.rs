//! Texty obchodu (`api/admin/texty`, `lib/shop-texty.ts`):
//!
//! - `GET /admin/texty` — znění (výchozí + uložené), uložené přepisy, vypnuté věty, kdy se
//!   texty naposledy změnily, adresa obchodu,
//! - `POST /admin/texty` `{texty?, vypnute?}` — uloží přes `setMerchantSettings` (kontrola
//!   délky a povinných značek `shopTextProblem`, sloučení, razítko změny) a obchod si texty
//!   obnoví hned (`refreshStorefront` se štítkem `shop-texty`).
//!
//! Neplatné tělo (neznámý klíč, chybějící povinná značka, moc dlouhý text) → Medusa i s hláškou.

use std::sync::Arc;

use axum::{
    extract::{Request, State},
    response::{IntoResponse, Response},
    routing::get,
    Json, Router,
};
use serde_json::{json, Map, Value};

use super::{products::raw, Raw};
use crate::{admin::merchant_settings::parse, error::ApiResult, store::texty::vychozi, AppState};

pub fn routes(r: Router<Arc<AppState>>) -> Router<Arc<AppState>> {
    r.route("/admin/texty", get(read).post(save))
}

fn storefront_url() -> String {
    let var = |k: &str| std::env::var(k).ok().filter(|v| !v.is_empty());
    var("STOREFRONT_PUBLIC_URL").or_else(|| var("MEDUSA_STOREFRONT_URL")).unwrap_or_default().trim_end_matches('/').to_string()
}

/// `resolveShopTexts` — výchozí znění + uložené (oříznuté), bez vypínání.
fn resolve(stored: Option<&Value>) -> Map<String, Value> {
    crate::store::texty::resolve_visible(stored, None)
}

fn odpoved(settings: &Map<String, Value>) -> Value {
    let off: Map<String, Value> = settings.get("shop_texts_off").and_then(Value::as_object).map(|o| o.iter().filter(|(_, v)| v.is_boolean()).map(|(k, v)| (k.clone(), v.clone())).collect()).unwrap_or_default();
    let updated = settings.get("shop_texts_updated_at").and_then(Value::as_str).filter(|s| !s.is_empty());
    let n = katalog();
    let mut texty = resolve(settings.get("shop_texts"));
    // Věty, jejichž úprava by se na webu neprojevila (má je blok na straně Web,
    // nebo je zákazník nevidí) — ve storefrontu `lib/texts.ts` mají `page: null`.
    texty.retain(|k, _| !n["vynechat"].as_array().is_some_and(|v| v.iter().any(|x| x == k.as_str())));
    json!({
        "texty": texty,
        "ulozene": settings.get("shop_texts").cloned().unwrap_or(json!({})),
        "vypnute": off,
        "updated_at": updated,
        "storefront_url": storefront_url(),
        // Kde se která věta ukazuje — stránka (u pokladny i krok) pro náhled ve Studiu.
        // Větu na ní najde obchod podle `#veta=<klíč>`.
        "nahledy": n["nahledy"],
        "nahledy_nazvy": n["nahledy_nazvy"],
        // Popisky, skupiny a výchozí znění píše `pnpm texty` ze `storefront/src/lib/texts.ts`.
        "meta": n["meta"],
        "oblasti": n["oblasti"],
        "skupiny": n["skupiny"],
        "vychozi": n["vychozi"],
    })
}

fn katalog() -> &'static Value {
    static N: std::sync::OnceLock<Value> = std::sync::OnceLock::new();
    N.get_or_init(|| serde_json::from_str(include_str!("texty_katalog.json")).unwrap_or_else(|_| json!({})))
}

async fn load(state: &AppState) -> ApiResult<Map<String, Value>> {
    let meta: Option<Option<Value>> = sqlx::query_scalar("select metadata from store where deleted_at is null order by created_at asc limit 1").fetch_optional(&state.db).await?;
    let Some(meta) = meta else { return Err(crate::error::ApiError::NotFound("No store found — merchant settings are stored on the store record.".into())) };
    Ok(parse(meta.as_ref().and_then(|m| m.get("merchant_settings"))))
}

async fn read(State(state): State<Arc<AppState>>) -> Response {
    match load(&state).await {
        Ok(s) => Json(odpoved(&s)).into_response(),
        Err(e) => e.into_response(),
    }
}

/// `shopTextProblem(key, value)` — délka (UTF-16 po oříznutí) a povinné značky.
fn text_ok(key: &str, value: &str) -> bool {
    let Some((max, _, znacky)) = vychozi().shop_text_meta.get(key) else { return false };
    let t = value.trim();
    if t.encode_utf16().count() > *max {
        return false;
    }
    t.is_empty() || znacky.iter().all(|(z, _)| t.contains(z.as_str()))
}

/// `shopTextsWriteSchema` / `shopTextsOffWriteSchema` (`strictObject`).
pub(super) fn valid(texty: Option<&Value>, vypnute: Option<&Value>) -> bool {
    let keys = &vychozi().shop_text_keys;
    let t_ok = match texty {
        None => true,
        Some(Value::Object(m)) => m.iter().all(|(k, v)| keys.contains(k) && v.as_str().is_some_and(|s| text_ok(k, s))),
        Some(_) => false,
    };
    let o_ok = match vypnute {
        None => true,
        Some(Value::Object(m)) => m.iter().all(|(k, v)| keys.contains(k) && v.is_boolean()),
        Some(_) => false,
    };
    t_ok && o_ok
}

async fn save(State(state): State<Arc<AppState>>, req: Request) -> Response {
    let raw: Raw = raw(req).await;
    let b = raw.json().unwrap_or_default();
    // `req.body?.texty as …` — jen objekt (pole / text by Medusa pustila do validátoru).
    let texty = b.get("texty").filter(|v| !v.is_null());
    let vypnute = b.get("vypnute").filter(|v| !v.is_null());
    if !valid(texty, None) {
        return super::settings::patch_error("shop_texts").into_response();
    }
    if !valid(None, vypnute) {
        return super::settings::patch_error("shop_texts_off").into_response();
    }
    let mut patch = Map::new();
    if let Some(t) = texty {
        patch.insert("shop_texts".into(), t.clone());
    }
    if let Some(v) = vypnute {
        patch.insert("shop_texts_off".into(), v.clone());
    }
    match super::settings::apply_patch(&state, &patch).await {
        Ok(Value::Object(settings)) => {
            super::events::refresh_storefront(&state.http, &json!({ "tags": ["shop-texty"], "everything": true })).await;
            Json(odpoved(&settings)).into_response()
        }
        Ok(_) => crate::error::ApiError::Other(anyhow::anyhow!("nastavení")).into_response(),
        Err(e) => e.into_response(),
    }
}

#[cfg(test)]
mod nahledy_test {
    #[test]
    fn nahledy_se_nactou() {
        let n = super::katalog();
        let m = n["nahledy"].as_object().expect("objekt");
        assert_eq!(m["pokladna.platba_uvod"], "/cz/checkout?step=payment&ukazka=1");
        assert!(m.values().all(|v| n["nahledy_nazvy"][v.as_str().unwrap()].is_string()));
        // Každá věta má buď místo, nebo důvod, proč se nenabízí.
        let vynechat: Vec<&str> = n["vynechat"].as_array().unwrap().iter().filter_map(|v| v.as_str()).collect();
        for k in &super::vychozi().shop_text_keys {
            assert!(m.contains_key(k.as_str()) != vynechat.contains(&k.as_str()), "{k}");
        }
        let o = super::odpoved(&Default::default());
        let k = "pokladna.platba_uvod";
        assert!(o["meta"][k]["label"].is_string() && o["vychozi"][k] == o["texty"][k]);
        assert!(o["texty"].get("kosik.prazdny").is_none() && o["texty"].get("pokladna.platba_uvod").is_some());
    }
}
