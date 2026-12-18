//! `POST /admin/osirele-ucty` — jedna oprava osiřelého účtu (`lib/orphaned-auth.ts` `spravUcet`).
//!
//! Tělo `{identityId, oprava}`, `oprava` ∈ `obnovit` | `prepojit` | `uvolnit`; odpověď `{zprava}`.
//! Nálezy se počítají znovu (`najdi_osirele_ucty`), každá varianta sedí jen na svůj nález —
//! jiná dopadne větou, ne chybou (schválně se nehádá, co se asi myslelo):
//!
//! - `obnovit` (stav `mekce-smazany`) — zákazník zpět i s adresami a skupinami smazanými s ním
//!   (Medusa `restoreCustomers` obnovuje i kaskádu),
//! - `prepojit` (stav `jiny-zakaznik`) — `app_metadata.customer_id` identity na náhradního
//!   zákazníka, ostatní klíče zůstanou,
//! - `uvolnit` — identita i její přihlašovací údaje pryč natvrdo (`deleteAuthIdentities`),
//!   e-mail je volný pro novou registraci. Jediná varianta, která maže.

use std::sync::Arc;

use axum::{
    extract::{Request, State},
    response::{IntoResponse, Response},
    routing::post,
    Json, Router,
};
use serde_json::{json, Value};

use super::products::raw;
use crate::error::ApiError;
use crate::AppState;

pub fn routes(r: Router<Arc<AppState>>) -> Router<Arc<AppState>> {
    r.route("/admin/osirele-ucty", post(oprav))
}

async fn oprav(State(state): State<Arc<AppState>>, req: Request) -> Response {
    let raw = raw(req).await;
    let Some(body) = raw.json() else { return ApiError::Invalid("Tělo požadavku musí být JSON objekt.".into()).into_response() };
    let identity = body.get("identityId").and_then(Value::as_str).filter(|s| !s.is_empty()).map(String::from);
    let oprava = body.get("oprava").and_then(Value::as_str).filter(|s| ["obnovit", "prepojit", "uvolnit"].contains(s)).map(String::from);
    let (Some(identity), Some(oprava)) = (identity, oprava) else {
        return ApiError::Invalid("Invalid request: 'identityId' (text) a 'oprava' (obnovit | prepojit | uvolnit) jsou povinné.".into()).into_response();
    };
    match sprav_ucet(&state.db, &identity, &oprava).await {
        Ok(zprava) => {
            tracing::info!("[osiřelé účty] {oprava} na {identity}: {zprava}");
            Json(json!({ "zprava": zprava })).into_response()
        }
        Err(e) => {
            tracing::error!("[osiřelé účty] oprava {oprava} na {identity} selhala: {e:?}");
            (axum::http::StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "message": "Opravu se nepodařilo provést." }))).into_response()
        }
    }
}

async fn sprav_ucet(db: &sqlx::PgPool, identity: &str, oprava: &str) -> Result<String, ApiError> {
    let nalezy = crate::admin::native::najdi_osirele_ucty(db).await?;
    let Some(ucet) = nalezy.iter().find(|u| u["identityId"].as_str() == Some(identity)) else {
        return Ok("Tenhle účet už v pořádku je — mezitím se to spravilo jinak.".into());
    };
    let stav = ucet["stav"].as_str().unwrap_or("");
    let customer_id = ucet["customerId"].as_str().unwrap_or("").to_string();
    let email = ucet["email"].as_str().unwrap_or("").to_string();
    let mut tx = db.begin().await?;
    let zprava = match oprava {
        "obnovit" => {
            if stav != "mekce-smazany" {
                return Ok("Obnovit jde jen měkce smazaný záznam; tenhle v databázi není.".into());
            }
            // Kaskáda: adresy a členství ve skupinách smazané spolu se zákazníkem (do minuty od něj).
            sqlx::query(
                "update customer_address set deleted_at = null, updated_at = now() where customer_id = $1 and deleted_at is not null
                   and deleted_at >= (select deleted_at - interval '1 minute' from customer where id = $1)",
            )
            .bind(&customer_id)
            .execute(&mut *tx)
            .await?;
            sqlx::query(
                "update customer_group_customer set deleted_at = null, updated_at = now() where customer_id = $1 and deleted_at is not null
                   and deleted_at >= (select deleted_at - interval '1 minute' from customer where id = $1)",
            )
            .bind(&customer_id)
            .execute(&mut *tx)
            .await?;
            sqlx::query("update customer set deleted_at = null, updated_at = now() where id = $1").bind(&customer_id).execute(&mut *tx).await?;
            format!("Zákazník {customer_id} obnoven i s adresami a objednávkami.")
        }
        "prepojit" => {
            let nahradni = ucet["nahradniId"].as_str().filter(|s| !s.is_empty());
            let (true, Some(nahradni)) = (stav == "jiny-zakaznik", nahradni) else {
                return Ok("Přepojit není na co — pod tímhle e-mailem jiný zákazník není.".into());
            };
            sqlx::query(
                "update auth_identity set app_metadata = coalesce(app_metadata, '{}'::jsonb) || jsonb_build_object('customer_id', $2::text), updated_at = now() where id = $1",
            )
            .bind(identity)
            .bind(nahradni)
            .execute(&mut *tx)
            .await?;
            format!("Přihlášení přepojeno na zákazníka {nahradni}.")
        }
        _ => {
            sqlx::query("delete from provider_identity where auth_identity_id = $1").bind(identity).execute(&mut *tx).await?;
            sqlx::query("delete from auth_identity where id = $1").bind(identity).execute(&mut *tx).await?;
            format!("E-mail {email} uvolněn. Účet si na něj jde znovu založit.")
        }
    };
    tx.commit().await?;
    Ok(zprava)
}
