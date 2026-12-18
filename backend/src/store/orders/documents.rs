//! `GET /store/orders/:id/documents` — dokumenty k objednávce na stránce objednávky
//! (`lib/order-documents.ts`): potvrzení objednávky / zakázky, faktury a dobropisy iDokladu,
//! obchodní podmínky a poučení ve verzi z objednávky, protokoly o nezávadnosti glazury.
//!
//! Přístup jako Medusa: přihlášený vlastník, nebo platný token (`?token=`). Chybějící PDF
//! potvrzení objednávky se vyrobí (vykreslí storefront, `checkout::documents`) a uloží do metadat.

use std::sync::Arc;

use axum::{
    extract::{Path, Request, State},
    http::StatusCode,
    response::{IntoResponse, Response},
    Json,
};
use serde_json::{json, Value};

use super::{access::verify_order_token, custom::optional_customer};
use crate::{
    checkout::{confirmation, documents, legal},
    error::ApiResult,
    provoz::Ctx,
    store::catalog::query_pairs,
    AppState,
};

const FIELDS: &[&str] = &[
    "id", "display_id", "created_at", "metadata", "payment_collections.metadata", "items.id", "items.title", "items.product_title", "items.metadata",
    "items.product.description",
];

/// `safe` — jen `[0-9A-Za-z_-]`, prázdné = „doklad“.
fn safe(v: &Value) -> String {
    let s: String = crate::body::js_string(v).chars().filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-').collect();
    if s.is_empty() {
        "doklad".into()
    } else {
        s
    }
}

fn text(meta: &Value, key: &str) -> Option<String> {
    meta.get(key).and_then(Value::as_str).filter(|s| !s.trim().is_empty()).map(str::to_string)
}

fn doc(key: String, title: &str, note: Option<String>, url: String, filename: String) -> Value {
    json!({ "key": key, "title": title, "note": note, "url": url, "filename": filename })
}

/// Přístup k dokumentům objednávky: přihlášený vlastník, nebo platný token.
async fn authorize(state: &AppState, id: &str, headers: &axum::http::HeaderMap, raw: &[(String, String)]) -> Result<(), Response> {
    let customer = optional_customer(state, headers).await.ok().flatten();
    let token = crate::store::orders::access::single_param(&raw, "token").filter(|t| !t.is_empty()).map(str::to_string);
    let token_ok = token.is_some() && verify_order_token(&state.cfg, id, token.as_deref());
    if customer.is_none() && !token_ok {
        return Err((StatusCode::UNAUTHORIZED, Json(json!({ "message": "Přihlaste se prosím." }))).into_response());
    }
    let owner: Option<Option<String>> = sqlx::query_scalar(r#"select customer_id from "order" where id = $1 and deleted_at is null"#).bind(id).fetch_optional(&state.db).await.unwrap_or(None);
    let Some(owner) = owner else { return Err((StatusCode::NOT_FOUND, Json(json!({ "message": "Objednávka nebyla nalezena." }))).into_response()) };
    if !token_ok && owner != customer {
        return Err((StatusCode::NOT_FOUND, Json(json!({ "message": "Objednávka nebyla nalezena." }))).into_response());
    }
    Ok(())
}

/// Lidský název souboru: „Potvrzení objednávky 133.pdf“, „Faktura 20260071.pdf“,
/// „Obchodní podmínky.pdf“. Znaky, které systémy v názvu nesnesou, pryč.
pub(crate) fn nice_filename(doc: &Value, order_number: &str) -> String {
    let title = doc.get("title").and_then(Value::as_str).unwrap_or("Dokument");
    let key = doc.get("key").and_then(Value::as_str).unwrap_or("");
    let note = doc.get("note").and_then(Value::as_str).unwrap_or("");
    let number = if key.starts_with("potvrzeni") {
        Some(order_number.to_string())
    } else {
        note.strip_prefix("č. ").map(str::to_string)
    };
    let name = match number.filter(|n| !n.trim().is_empty()) {
        Some(n) => format!("{title} {n}"),
        None => title.to_string(),
    };
    let clean: String = name.chars().filter(|c| !matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|') && !c.is_control()).collect();
    format!("{}.pdf", clean.trim())
}

/// `Content-Disposition` s českým názvem (RFC 6266/5987) a ASCII zálohou pro staré klienty.
fn disposition(kind: &str, nice: &str, ascii: &str) -> String {
    let encoded = crate::email::encode_uri_component(nice).replace('\'', "%27").replace('(', "%28").replace(')', "%29").replace('*', "%2A");
    let ascii: String = ascii.chars().filter(|c| c.is_ascii_graphic() && *c != '"' && *c != '\\').collect();
    format!("{kind}; filename=\"{ascii}\"; filename*=UTF-8''{encoded}")
}

/// `GET /store/orders/:id/documents/:key/file[?stahnout=1]` — jeden dokument objednávky
/// jako soubor. Stránka objednávky na něj odkazuje přes vlastní adresu obchodu, aby
/// prohlížeč dostal český název souboru (atribut `download` u cizí domény neplatí)
/// a náhled se otevřel v prohlížeči (`inline`).
pub async fn file(State(state): State<Arc<AppState>>, Path((id, key)): Path<(String, String)>, req: Request) -> Response {
    let (headers, raw) = (req.headers().clone(), query_pairs(&req));
    drop(req);
    if let Err(r) = authorize(&state, &id, &headers, &raw).await {
        return r;
    }
    let download = raw.iter().any(|(k, v)| k == "stahnout" && v != "0" && !v.is_empty());
    let ctx = Ctx::new(state.db.clone(), state.http.clone(), state.cfg.clone());
    let list = match documents_of(&ctx, &id).await {
        Ok(l) => l,
        Err(e) => return e.into_response(),
    };
    let Some(doc) = list.iter().find(|d| d.get("key").and_then(Value::as_str) == Some(key.as_str())) else {
        return (StatusCode::NOT_FOUND, Json(json!({ "message": "Dokument nebyl nalezen." }))).into_response();
    };
    let url = doc.get("url").and_then(Value::as_str).unwrap_or("");
    if !url.starts_with("http") {
        return (StatusCode::NOT_FOUND, Json(json!({ "message": "Dokument nebyl nalezen." }))).into_response();
    }
    let fetched = state.http.get(crate::store::private_files::fetchable_url(url)).timeout(std::time::Duration::from_secs(60)).send().await;
    let bytes = match fetched {
        Ok(r) if r.status().is_success() => match r.bytes().await {
            Ok(b) => b,
            Err(e) => {
                tracing::warn!("[dokumenty] {id} {key}: {e}");
                return (StatusCode::BAD_GATEWAY, Json(json!({ "message": "Dokument se teď nepodařilo načíst." }))).into_response();
            }
        },
        Ok(r) => {
            tracing::warn!("[dokumenty] {id} {key}: HTTP {}", r.status());
            return (StatusCode::BAD_GATEWAY, Json(json!({ "message": "Dokument se teď nepodařilo načíst." }))).into_response();
        }
        Err(e) => {
            tracing::warn!("[dokumenty] {id} {key}: {e}");
            return (StatusCode::BAD_GATEWAY, Json(json!({ "message": "Dokument se teď nepodařilo načíst." }))).into_response();
        }
    };
    let order_number: Option<Value> = sqlx::query_scalar(r#"select to_jsonb(display_id) from "order" where id = $1"#).bind(&id).fetch_optional(&state.db).await.ok().flatten();
    let nice = nice_filename(doc, &order_number.map(|v| crate::body::js_string(&v)).unwrap_or_default());
    let ascii = doc.get("filename").and_then(Value::as_str).unwrap_or("dokument.pdf");
    let cd = disposition(if download { "attachment" } else { "inline" }, &nice, ascii);
    (
        StatusCode::OK,
        [
            (axum::http::header::CONTENT_TYPE, "application/pdf".to_string()),
            (axum::http::header::CONTENT_DISPOSITION, cd),
            (axum::http::header::CACHE_CONTROL, "private, no-store".to_string()),
        ],
        bytes,
    )
        .into_response()
}

pub async fn get(State(state): State<Arc<AppState>>, Path(id): Path<String>, req: Request) -> Response {
    let (headers, raw) = (req.headers().clone(), query_pairs(&req));
    drop(req);
    if let Err(r) = authorize(&state, &id, &headers, &raw).await {
        return r;
    }
    let ctx = Ctx::new(state.db.clone(), state.http.clone(), state.cfg.clone());
    // Chybí PDF potvrzení → vyrobí se a zapíše (bez `ENGINE_WRITE` se jen vyrobí, adresa se neuloží).
    match documents_of(&ctx, &id).await {
        Ok(list) => Json(json!({ "documents": list })).into_response(),
        Err(e) => e.into_response(),
    }
}

/// `orderDocuments`.
pub async fn documents_of(ctx: &Ctx, order_id: &str) -> ApiResult<Vec<Value>> {
    let Some(order) = crate::checkout::graph::order(&ctx.db, order_id, FIELDS).await.map_err(crate::error::ApiError::Other)? else { return Ok(vec![]) };
    let disp = order.get("display_id").cloned().unwrap_or(Value::Null);
    let number = safe(&disp);
    let mut docs = Vec::new();
    let meta = order.get("metadata").cloned().unwrap_or(Value::Null);

    // 1) Potvrzení objednávky / zakázky.
    let productions: Vec<(String, Option<String>, Option<String>)> =
        sqlx::query_as("select id, confirmation_pdf_url, line_item_id from production_order where order_id = $1 and deleted_at is null order by id")
            .bind(order_id)
            .fetch_all(&ctx.db)
            .await
            .unwrap_or_default();
    let commission_checkout = order.get("payment_collections").and_then(Value::as_array).is_some_and(|cs| {
        cs.iter().any(|c| {
            let m = c.get("metadata");
            m.and_then(|m| m.get("made_to_order")).is_some_and(|v| !matches!(v, Value::Null | Value::Bool(false)) && v != &json!(0) && v != &json!(""))
                && m.and_then(|m| m.get("production_lines")).and_then(Value::as_array).is_some_and(|a| !a.is_empty())
        })
    });
    let commission = commission_checkout || !productions.is_empty();
    if commission {
        let with_pdf: Vec<&(String, Option<String>, Option<String>)> = productions.iter().filter(|p| p.1.as_deref().is_some_and(|u| !u.is_empty())).collect();
        let n = with_pdf.len();
        for (i, (pid, url, line)) in with_pdf.into_iter().enumerate() {
            let note = if n > 1 {
                order
                    .get("items")
                    .and_then(Value::as_array)
                    .and_then(|a| a.iter().find(|it| it.get("id").and_then(Value::as_str) == line.as_deref()))
                    .and_then(|it| it.get("product_title").and_then(Value::as_str))
                    .map(str::to_string)
            } else {
                None
            };
            let file = format!("Potvrzeni-zakazky-{number}{}.pdf", if n > 1 { format!("-{}", i + 1) } else { String::new() });
            docs.push(doc(format!("potvrzeni-zakazky-{pid}"), "Potvrzení zakázky", note, url.clone().unwrap_or_default(), file));
        }
    } else {
        let url = match text(&meta, "confirmation_pdf_url") {
            Some(u) => Some(u),
            None => match documents::build_order_confirmation(ctx, order_id).await {
                Ok(b) => {
                    let saved = if ctx.cfg.writes { documents::save_order_confirmation_pdf(ctx, order_id, &b).await } else { Ok(()) };
                    if let Err(e) = saved {
                        tracing::warn!("[dokumenty] #{}: potvrzení objednávky — {e:#}", crate::body::js_string(&disp));
                    }
                    Some(b.url)
                }
                Err(e) => {
                    tracing::warn!("[dokumenty] #{}: potvrzení objednávky — {e:#}", crate::body::js_string(&disp));
                    None
                }
            },
        };
        if let Some(url) = url.filter(|u| !u.is_empty()) {
            docs.push(doc("potvrzeni-objednavky".into(), "Potvrzení objednávky", Some("Kupní smlouva — co bylo sjednáno".into()), url, format!("Potvrzeni-objednavky-{number}.pdf")));
        }
    }

    // 2) Faktury a dobropisy z iDokladu.
    if let Some(pdf) = text(&meta, "idoklad_invoice_pdf_url") {
        let num = text(&meta, "idoklad_invoice_number");
        let file = format!("faktura-{}.pdf", safe(&json!(num.clone().unwrap_or_else(|| number.clone()))));
        docs.push(doc("faktura".into(), if commission { "Faktura — záloha" } else { "Faktura" }, num.map(|n| format!("č. {n}")), pdf, file));
    }
    let bal_id = meta.get("idoklad_balance_invoice_id").map(|v| crate::provoz::customer_email::to_number(Some(v))).unwrap_or(0.0);
    let bal_num = text(&meta, "idoklad_balance_invoice_number");
    let bal_err = text(&meta, "idoklad_balance_invoice_error");
    if bal_id > 0.0 || bal_num.is_some() || bal_err.is_some() {
        if let Some(pdf) = text(&meta, "idoklad_balance_invoice_pdf_url") {
            let file = format!("faktura-{}.pdf", safe(&json!(bal_num.clone().unwrap_or_else(|| format!("{number}-doplatek")))));
            docs.push(doc("faktura-doplatek".into(), "Faktura — doplatek", bal_num.map(|n| format!("č. {n}")), pdf, file));
        }
    }
    let notes: Vec<Value> = meta
        .get("idoklad_credit_notes")
        .and_then(Value::as_array)
        .map(|a| a.iter().filter(|e| e.get("refund_id").is_some_and(Value::is_string) && e.get("pdf_url").is_some_and(|u| !u.is_null() && u != &json!(""))).cloned().collect())
        .unwrap_or_default();
    for n in &notes {
        let nnum = n.get("number").filter(|v| !v.is_null() && v != &&json!("")).map(crate::body::js_string);
        docs.push(doc(
            format!("dobropis-{}", n.get("id").map(crate::body::js_string).unwrap_or_default()),
            "Opravný daňový doklad (dobropis)",
            nnum.map(|x| format!("č. {x}")),
            n.get("pdf_url").map(crate::body::js_string).unwrap_or_default(),
            format!("dobropis-{}.pdf", safe(n.get("number").unwrap_or(&Value::Null))),
        ));
    }
    if notes.is_empty() {
        if let Some(pdf) = text(&meta, "idoklad_credit_note_pdf_url") {
            let num = meta.get("idoklad_credit_note_number").and_then(Value::as_str).map(str::to_string);
            let file = format!("dobropis-{}.pdf", safe(&json!(num.clone().unwrap_or_else(|| number.clone()))));
            docs.push(doc("dobropis".into(), "Opravný daňový doklad (dobropis)", num.map(|n| format!("č. {n}")), pdf, file));
        }
    }

    // 3) Obchodní podmínky a poučení — verze z objednávky.
    let (legal_info, _) = legal::order_legal_info(ctx, &order, None);
    for key in ["terms", "withdrawal"] {
        let d = &legal_info[key];
        let Some(pdf) = d.get("pdf_url").and_then(Value::as_str).filter(|s| !s.is_empty()) else { continue };
        let slug = d["slug"].as_str().unwrap_or("");
        docs.push(doc(
            slug.to_string(),
            if slug == "obchodni-podminky" { "Obchodní podmínky" } else { "Poučení o odstoupení a formulář" },
            Some(format!("verze ze dne {}", d["version_label"].as_str().unwrap_or(""))),
            pdf.to_string(),
            format!("{slug}-{}.pdf", d["version"].as_str().unwrap_or("")),
        ));
    }

    // 4) Protokol o nezávadnosti glazury.
    let glaze = confirmation::glaze_for_order(&order, &confirmation::fetch_glaze_protocols(ctx).await);
    for (i, d) in glaze.documents.iter().enumerate() {
        let note: Vec<String> = [d.get("glaze"), d.get("laboratory")].into_iter().flatten().filter(|v| !v.is_null() && v != &&json!("")).map(crate::body::js_string).collect();
        docs.push(doc(
            format!("protokol-glazury-{}", i + 1),
            "Protokol o nezávadnosti glazury",
            if note.is_empty() { None } else { Some(note.join(" · ")) },
            d.get("url").map(crate::body::js_string).unwrap_or_default(),
            glaze.attachments.get(i).map(|a| a.filename.clone()).unwrap_or_else(|| format!("protokol-glazury-{}.pdf", i + 1)),
        ));
    }
    Ok(docs)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn nice_filename_cesky() {
        let potvrzeni = json!({ "key": "potvrzeni-objednavky", "title": "Potvrzení objednávky", "note": "Kupní smlouva — co bylo sjednáno" });
        assert_eq!(nice_filename(&potvrzeni, "133"), "Potvrzení objednávky 133.pdf");
        let faktura = json!({ "key": "faktura", "title": "Faktura", "note": "č. 20260071" });
        assert_eq!(nice_filename(&faktura, "133"), "Faktura 20260071.pdf");
        let op = json!({ "key": "obchodni-podminky", "title": "Obchodní podmínky", "note": "verze ze dne 15. 12. 2026" });
        assert_eq!(nice_filename(&op, "133"), "Obchodní podmínky.pdf");
        let divne = json!({ "key": "x", "title": "A/B: \"c\"?" });
        assert_eq!(nice_filename(&divne, "1"), "AB c.pdf");
    }

    #[test]
    fn disposition_s_ceskym_nazvem() {
        let cd = disposition("attachment", "Potvrzení objednávky 133.pdf", "Potvrzeni-objednavky-133.pdf");
        assert_eq!(cd, "attachment; filename=\"Potvrzeni-objednavky-133.pdf\"; filename*=UTF-8''Potvrzen%C3%AD%20objedn%C3%A1vky%20133.pdf");
    }
}
