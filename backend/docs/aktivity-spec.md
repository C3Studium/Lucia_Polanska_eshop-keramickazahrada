# Aktivity FOM: kroužky a tábory (implementační spec v1)

Stav: 7. 12. 2026. Nahrazuje návrh z 5. 12. (commit `0bd7e1a`), který ještě počítal s Medusou
a sdílenou databází. Jeho rešerše pojišťoven (§11 tam) a podrobnosti „později“ platí dál.

**Kde se staví:** `fom-web+eshop` (Rust v `backend-rs/`, web v `storefront/`) a `valecms` (Studio).
Rust modul je samostatný (`src/activities/`, jedna migrace, vlastní env proměnné), aby šel
později beze změny zkopírovat do šablony `ValeEcom-v2`. Nic se necommituje bez pokynu Matěje.

**Rozsah v1 (dnes v noci):** kroužky (skupiny, sezóna a pololetí, přihláška rodičem, schválení,
předpisy, platba přes ComGate aktivit nebo převodem, docházka a checklist ve Studiu, prezenční listina),
tábory (přihláška s údaji dítěte a rodiče, zdraví a souhlasy, kapacita a náhradníci, předregistrace,
záloha a doplatek, dokumenty), účet rodiče s dětmi, potvrzení pro pojišťovny, doklady o platbě,
e-maily a joby. Co je označené **[později]**, se dnes nestaví, ale API na to nechává místo.

---

## 0. Rozhodnutí

| # | Rozhodnutí |
|---|---|
| R1 | Aktivity **nejsou produkty ani košík e-shopu**. Mají vlastní tabulky `act_*`. E-shop (merch, zisk) a aktivity (neziskový spolek) mají oddělené peníze, číselné řady i doklady. |
| R2 | Rodič = existující **`customer`** (přihlášení e-shopu v Rustu). Údaje rodiče (jméno, e-mail, telefon, adresa) se čtou z `customer` / `customer_address`, nekopírují se. Do přihlášky tábora se ale **zmrazí** (`application.parents`), protože PDF přihlášky se nesmí měnit. |
| R3 | Peníze v DB v haléřích (`*_minor bigint`). Storefront dostává **koruny** (`amount: number`), protože jeho typy (`Charge.amount`) jsou v Kč. Admin API dává obojí (`amount`, `amount_minor`). |
| R4 | **Vlastní obchodník ComGate** pro aktivity (`COMGATE_ACTIVITIES_*`) a vlastní webhook `/hooks/activities/comgate`. Použije se klient `integrations::comgate::Client` s **druhou** `comgate::Config`. E-shopových `COMGATE_*` se nic nedotýká. |
| R5 | Doklady aktivit vystavuje Rust **vlastní řadou**. Spolek není plátce DPH, doklad je „Potvrzení o přijetí platby“. iDoklad se pro aktivity v1 nepoužívá. |
| R6 | **PDF kreslí storefront** (`POST /api/internal/pdf/render`, nové typy `activity-*`, §4). Rust skládá data, volá `checkout::documents::render_pdf`, ukládá do soukromého úložiště (`store::private_files::private_put`) a vydává podepsané odkazy. Doklad se kreslí ze zmrazeného `facts`, ne z živých dat. |
| R7 | E-maily posílá Rust přes storefront (`POST /api/internal/email/send`, `crate::email`), šablony `act-*` (§6), vždy s `idempotency_key`. |
| R8 | Tréninky (`act_session`) **generuje backend** z rozvrhu skupiny, sezóny a volna. Docházku a checklist zapisuje trenér ve Studiu na telefonu. |
| R9 | Den v týdnu je v DB **ISO, 1 = pondělí … 7 = neděle**. Převod dělá Rust. Účet rodiče (`Kid.slots[].d`) má **0 = neděle** (JS `getDay`), veřejná nabídka (`activities.ts`, `Group.days`) má **0 = pondělí**. |
| R10 | Data v JSON pro storefront jsou `"YYYY-MM-DD"` (storefront je převede funkcí `D()` na místní datum). Okamžiky jsou ISO 8601. „Dnes“ se počítá v `Europe/Prague`. |
| R11 | Číslo pojištěnce (= rodné číslo) se ukládá **jen v přihlášce tábora**, protože vedoucí ho potřebuje u lékaře. Smaže se 6 měsíců po konci tábora (**[později]** job; v1 jen sloupec `purge_after`). U dítěte se drží jen maska `•••• •• 5678` pro zobrazení. |

---

## 1. Datový model (migrace `backend-rs/migrations/0003_activities.sql`)

Migrace se přidá do `MIGRATIONS` v `src/migrate.rs` (`("0003_activities", include_str!(…))`).
FOM běží na vlastní prázdné DB, takže se pustí normálně. Id mají tvar `<prefix>_<ULID>` (`src/ids.rs`).
Všude navíc `created_at timestamptz not null default now()` a `updated_at timestamptz not null default now()`.
Kmenové tabulky (označené †) mají `deleted_at timestamptz` a výpisy je filtrují.

### 1.1 Spolek a nastavení

**act_settings** (jeden řádek, `id text pk default 'fom'`)
| sloupec | typ | pozn. |
|---|---|---|
| org_name | text | `Family of move, z.s.` |
| org_ico | text | `06262112` |
| org_address | text | `Otavská 1072, 397 01 Písek` |
| org_registry | text | `L 7340 vedená u Krajského soudu v Českých Budějovicích` |
| org_email, org_phone, org_web | text | `info@familyofmove.cz`, …, `familyofmove.cz` |
| signer_name, signer_role | text | kdo podepisuje potvrzení (statutár) |
| coach_qualification | text | věta do potvrzení pro pojišťovny („Trenéři s licencí III. třídy…“) |
| bank_account | text | `2501267570/2010` |
| bank_iban | text | `CZ…` (pro QR / SPD) |
| bank_name | text | `Fio banka` |
| vat_note | text | `Spolek není plátcem DPH.` |
| payment_due_days | smallint default 14 | splatnost předpisu kroužku od schválení |
| reminder_days_before | smallint default 3 | |
| overdue_days | smallint[] default '{3,14}' | upomínky po splatnosti |
| checklist_template | jsonb | `[{ "id": "space", "label": "Kontrola prostoru a překážek" }, …]`, výchozí pro všechny skupiny |
| notify_email | text null | kam chodí upozornění správci (jinak `OWNER_NOTIFICATION_EMAIL`) |

**act_staff** † (`astf_`, trenéři; spravuje owner ve Studiu, viz §2)
`email citext unique` (= `sub` tokenu Studia) · `name text` · `phone text null` ·
`qualification text null` · `active bool default true`.

**act_season** (`aseas_`) · `code text unique` (`2026/27`) · `title text` · `starts_on date` · `ends_on date` ·
`h1_starts_on, h1_ends_on, h2_starts_on, h2_ends_on date` · `lessons_start_on date null` (první trénink, FOM 23. 9. 2026) ·
`registration_open bool default false` · `current bool default false` (právě jedna).

**act_closure** (`aclo_`, volno) · `season_id fk null` · `group_id fk null` (null = celý spolek) ·
`from_on date` · `to_on date` · `label text` (`Vánoční pauza`).

### 1.2 Kroužky

**act_club** † (`aclub_`, program kroužku, třeba „Parkourový kroužek Písek“)
`title text` · `key text` (obsahový klíč pro Studio a web, `krouzky`) · `description text null` ·
`prices jsonb not null`: ceník podle počtu tréninků týdně a plánu, v haléřích,
`{"1":{"term":200000,"year":400000},"2":{"term":370000,"year":740000}}` ·
`insurable bool default true` (předpisy jdou na potvrzení pro pojišťovnu) ·
`terms_version text null` (verze podmínek ze Studia, ukládá se do přihlášky).

**act_group** † (`agrp_`, skupina = jedna nabídka v sezóně)
`club_id fk` · `season_id fk` · `name text` (`Začátečníci`) · `level text null` · `age_label text` (`6–9 let`) ·
`age_min, age_max smallint null` · `venue_name text` (`ZŠ Edvarda Beneše, Mírové nám. 1466, Písek`) · `venue_short text` (`Písek · ZŠ E. Beneše`) ·
`capacity smallint null` (na jeden trénink, tedy slot; null = bez omezení) · `auto_confirm bool default false` ·
`waitlist bool default true` · `public bool default true` · `state text check in ('draft','open','closed','archived')` ·
`checklist jsonb null` (přepíše výchozí checklist) · `sort smallint default 0`.

**act_group_slot** (`aslot_`) · `group_id fk` · `weekday smallint check 1..7` · `starts_time time` · `ends_time time`.
Dítě si vybere jeden nebo víc slotů skupiny. Počet slotů je klíč ceníku (`"1"`, `"2"`).

**act_group_staff** · `group_id fk` · `staff_id fk` · `role text check in ('lead','assistant') default 'lead'` · `pk(group_id, staff_id)`.

**act_session** (`ases_`, trénink; generuje backend, §7)
`group_id fk` · `slot_id fk null` (null = mimořádný) · `on_date date` · `starts_time, ends_time time` ·
`state text check in ('scheduled','cancelled','held') default 'scheduled'` · `cancel_reason text null` ·
`checklist jsonb not null default '[]'` (`[{id,label,done,by,at}]`, při vzniku se zkopíruje ze šablony) ·
`note text null` (poznámka trenéra) · `closed_at timestamptz null` · `closed_by text null` (staff id) ·
`unique(group_id, slot_id, on_date)`.

**act_attendance** · `session_id fk` · `child_id fk` · `status text check in ('present','absent','excused')` ·
`source text check in ('coach','parent','admin')` · `recorded_by text` · `recorded_at timestamptz` · `pk(session_id, child_id)`.
Omluva rodiče je řádek `excused` / `parent`. Trenér ho smí přepsat na `present`.

### 1.3 Tábory

**act_camp** † (`acamp_`, turnus)
| sloupec | typ | pozn. |
|---|---|---|
| title | text | `Parkour camp Štědronín 2027` |
| short | text | zkratka do kalendáře, `T1` |
| kind | text check in ('residential','day') | pobytový / příměstský |
| starts_on, ends_on | date | |
| daily_time | text null | příměstský: `8:00–16:00` |
| place, address | text | `Štědronín`, `Rekreační středisko Štědronín, …` |
| age_min, age_max | smallint null | věk k prvnímu dni tábora |
| age_label | text | `od 9 let` |
| capacity | smallint | |
| price_minor | bigint | `750000` |
| member_price_minor | bigint null | cena pro děti s potvrzenou přihláškou na kroužek v aktuální sezóně |
| deposit_minor | bigint null | null = platí se celé najednou |
| deposit_due_days | smallint default 7 | splatnost zálohy od přihlášení |
| balance_due_on | date null | splatnost doplatku |
| full_payment_after | date null | po tomto dni se platí celé najednou (výchozí = `balance_due_on`) |
| state | text check in ('draft','prereg','open','closed','finished','cancelled') | `prereg` = „předběžná registrace, zatím neplaťte“ |
| registration_opens_at | timestamptz null | |
| includes | text | co je v ceně |
| info_sections | jsonb | `[{title, text}]`: info pro rodiče (sraz, odjezd, co s sebou, kontakt na vedoucího) |
| info_send_days_before | smallint default 14 | kdy poslat info rodičům |
| required_docs | jsonb | `[{key:"posudek", title:"Posudek o zdravotní způsobilosti", note:"platný 2 roky"}, {key:"bezinfekcnost", title:"Prohlášení o bezinfekčnosti", note:"podepsat v den odjezdu"}, {key:"prukaz", title:"Kopie kartičky pojišťovny"}]` |
| cancellation_tiers | jsonb | `[{days_before:14, fee_percent:80},{days_before:7,fee_percent:60},{days_before:3,fee_percent:30}]` (výklad viz O1) |
| tshirt_sizes | text[] | `{"122","134","146","158","XS","S","M"}` (tričko je v ceně) |
| insurable | bool default true | |
| terms_version | text null | |
| public | bool default true | |

**act_camp_staff** · `camp_id fk` · `staff_id fk` · `role text` (`lead`, `medic`, `coach`) · `pk(camp_id, staff_id)`.

### 1.4 Děti a přihlášky

**act_child** † (`achild_`)
`customer_id text not null` (rodič, `customer.id`) · `first_name, last_name text` · `birth_date date` ·
`color text`, `text_color text` (barva v účtu; přiděluje backend z palety `KID_COLORS` storefrontu) ·
`insurer_code text null` (`111`…) · `insured_mask text null` (`•••• •• 5678`) · `level text null` (nastavuje trenér, `Level 2 · Skokan`) ·
`health_note text null` · `contacts jsonb not null default '[]'` (`[{name, rel, tel}]`) ·
`consent_photo bool default false`, `consent_alone bool default false`, `consent_share bool default true` ·
`consents_log jsonb not null default '[]'` (`[{key, value, at, by}]`, jen přidávání).

**act_registration** † (`areg_`, přihláška; jedna tabulka pro kroužek i tábor)
| sloupec | typ | pozn. |
|---|---|---|
| no | text unique | `PK-2026-0012` (kroužek), `PT-2027-0004` (tábor) |
| kind | text check in ('club','camp') | |
| customer_id | text | rodič |
| child_id | fk | |
| group_id | fk null | kroužek |
| slot_ids | text[] | vybrané sloty skupiny |
| plan | text null check in ('term','year') | kroužek |
| period | text null check in ('h1','h2','year') | za které období je první předpis |
| camp_id | fk null | tábor |
| state | text check in ('submitted','prereg','waitlist','confirmed','cancel_requested','cancelled','ended') | |
| waitlist_pos | int null | |
| price_minor | bigint | cena v okamžiku přihlášení (po slevě člena) |
| price_note | text null | `cena pro člena kroužku` |
| renew | bool default true | kroužek pokračuje i v dalším pololetí |
| application | jsonb not null default '{}' | tábor: formulář (§3.3), zmrazený |
| insured_no | text null | tábor: číslo pojištěnce (R11) |
| purge_after | date null | |
| terms_version | text null | |
| note_parent | text null | poznámka rodiče |
| note_internal | text null | |
| cancel_reason | text null | |
| confirmed_at, cancelled_at | timestamptz null | |

Jedinečnost: `unique(child_id, group_id) where state not in ('cancelled','ended') and deleted_at is null`
a `unique(child_id, camp_id) where state <> 'cancelled' and deleted_at is null`.

### 1.5 Peníze

**act_charge** (`achg_`, předpis; nikdy se nemaže, jen `void`)
| sloupec | typ | pozn. |
|---|---|---|
| no | text unique | `P-2027-0018` kurzovné, `T-2027-0004A` záloha, `T-2027-0004B` doplatek, `T-2027-0004` celá částka, `C-…` členský příspěvek, `M-…` ruční |
| vs | text unique | 10 číslic `<druh><rr><pořadí 7>`, druh P = 1, T = 2, C = 3, M = 9 → `1270000018` |
| kind | text check in ('club_term','club_year','camp_deposit','camp_balance','camp_full','membership','manual') | |
| customer_id | text | |
| child_id | fk null | null = za rodinu |
| registration_id | fk null | |
| title | text | `Kurzovné · 1. pololetí 2026/27` |
| subtitle | text | `Začátečníci · St 16:00 · září–leden` |
| amount_minor | bigint check > 0 | |
| due_on | date | |
| covers_from, covers_to | date null | období, které předpis kryje (storefront `extends`, „zaplaceno do“) |
| insurable | bool | |
| state | text check in ('open','paid','void','refunded') | |
| paid_at | timestamptz null | |
| paid_method | text null check in ('card','wallet','transfer','cash') | |
| payment_id | fk null | |
| reminders | jsonb default '[]' | odeslané upomínky `[{level, at}]` |
| void_reason | text null | |

**act_payment** (`apay_`, id je zároveň `refId` pro ComGate)
`customer_id` · `charge_ids text[]` · `amount_minor bigint` · `method text` (`card`, `wallet`, `transfer`, `cash`) ·
`provider text` (`comgate`, `manual`) · `trans_id text null unique` · `state text check in ('created','pending','paid','cancelled','failed')` ·
`redirect_url text null` · `paid_at null` · `raw jsonb` · `refunded_minor bigint default 0` · `created_by text` (customer / staff).

**act_refund** (`aref_`) · `payment_id fk` · `charge_id fk null` · `amount_minor` · `reason text` ·
`state text check in ('done','failed','manual')` · `provider_ref text null` · `created_by text`.

### 1.6 Doklady, pojišťovny, pomocné

**act_document** (`adoc_`)
`kind text check in ('receipt','club_registration','camp_application','camp_info','insurance_confirmation','attendance_sheet','checklist','camp_roster','export')` ·
`number text null` (`D-2027-0001` doklad, `R-2026-031` pojišťovna) · `customer_id null` · `child_id null` · `registration_id null` ·
`charge_id null` · `payment_id null` · `group_id null` · `session_id null` · `camp_id null` ·
`facts jsonb` (vstup PDF, §4) · `file_key text` · `sha256 text` · `issued_at` · `voided_at null`.
Doklady rodiče (`receipt`, `club_registration`, `camp_application`, `camp_info`, `insurance_confirmation`) mají `customer_id` a jsou vidět v účtu.

**act_insurer** · `code text pk` · `short` · `name` · `amount_minor bigint` (orientační nejvyšší příspěvek) · `how text` (věta pro rodiče) ·
`own_form bool` · `year smallint` · `source_url text null` · `active bool`.
Seed 2026: 111 VZP 2000 Kč · 201 VoZP 1000 · 205 ČPZP 700 (kroužky) · 207 OZP 1000 (50 % účtenky) · 209 ZPŠ 800 · 211 ZPMV 1500 · 213 RBP 1000 (neověřeno).
`own_form` je všude `false`: rodič žádá sám s naším dokladem. Vlastní formulář má ČPZP jen u pobytů.

**act_insurance_request** (`ains_`)
`no text unique` (`R-2026-031`) · `customer_id` · `child_id fk` · `insurer_code` · `charge_ids text[]` ·
`mode text check in ('pdf','form')` · `form_file_key text null` (nahraný formulář pojišťovny) ·
`status text check in ('wait','done','rejected')` · `document_id fk null` · `text text` (věta pro účet) · `reject_reason null`.

**act_sequence** · `series text` · `year smallint` · `last int` · `pk(series, year)` (čísla pod `SELECT … FOR UPDATE`).

**act_audit** (bigserial, jen přidávání) · `at` · `actor text` (`customer:cus_…`, `staff:astf_…`, `owner:email`, `system`) · `action text` · `entity text` · `entity_id text` · `diff jsonb`.
Audit se píše u zápisů adminu, docházky, peněz a u čtení zdravotních údajů trenérem.

**[později]** omluvy s náhradami a kredity (`act_makeup_*`), zkušební lekce (`act_trial`), akce a jamy, workshopy pro školy,
párování převodů z Fio, druhý rodič, sourozenecká sleva, šifrování zdravotních poznámek, GDPR export a výmaz.

---

## 2. Přihlášení a oprávnění

### 2.1 Rodič (storefront)
`/store/activities/*` chce publishable key (`keys::require_publishable_key`). Soukromé routy navíc
`auth::context::authenticate(CUSTOMER)`, takže `customer_id = actor_id`. Každý dotaz filtruje
podle `customer_id`. Cizí id vrací **404**. Zápisové routy mají `.route_layer(writes())` a deník
jako `/store/courses/*` v `store/orders/mod.rs`.

### 2.2 Studio → Rust
Studio volá `/admin/activities/*` přes svůj proxy (`/api/cms/shop/admin/activities/...`,
`valecms/src/server/shopAdmin.js`) s **existujícím tokenem Studia**:
`Authorization: Bearer <JWT HS256, STUDIO_SHARED_SECRET>`, claims
`{iss:"valecms-studio", sub:<email>, role:"admin"|"owner"|"member", iat, exp ≤ iat+60}`.
Rust ho dnes ověřuje v `src/auth/context.rs › studio_context` a pouští jen `owner|admin`
(a chce uživatele Rustu se stejným e-mailem). **Pro zbytek `/admin/*` se to nemění.**

### 2.3 Router aktivit má vlastní vrstvu `activities_auth`
Middleware v `src/activities/auth.rs` jen nad routerem `/admin/activities/*`:
1. Token ověří stejně jako `studio_context` (podpis, `iss`, `exp - iat ≤ 60`, posun 30 s), ale přijme
   `role ∈ {admin, owner, member}`. Ověřování je vhodné vytáhnout ze `studio_context` do společné funkce
   (`verify_studio_claims`), aby se pravidla nerozešla. Přijme i běžnou admin session nebo bearer Rustu
   (`authenticate(USER)`); to se počítá jako `admin`.
2. `admin` / `owner` → `Actor::Manager { email }`: všechno v `/admin/activities/*`. Uživatele Rustu
   nevyžaduje. Do auditu jde `owner:<email>`.
3. `member` → hledá `act_staff` podle `lower(email) = sub` a `active`. Bez záznamu vrací **403**
   `{type:"not_allowed", message:"Nejste v aktivitách vedený jako trenér."}`. Se záznamem je to
   `Actor::Coach { staff_id }`.
4. Trenér smí **jen routy označené „T“** v §3.2, a to jen u **svých** skupin a táborů
   (`act_group_staff`, `act_camp_staff`). Cizí skupina vrací 404, ostatní routy 403.
5. `member` **nikdy** neprojde ostatními `/admin/*` routami. `studio_context` zůstává jen pro `owner|admin`.

Kdo je trenér, rozhoduje `act_staff` v Rustu. Spravuje ho owner ve Studiu (Nastavení aktivit → Trenéři).
Studio žádnou novou roli nepotřebuje.

---

## 3. HTTP API

Konvence: JSON, chyby `{type, message}` (`error.rs`), `message` česky pro člověka.
Validace vrací `400 invalid_data`, plná kapacita nebo špatný stav `409 conflict`.
Zápisy berou volitelnou hlavičku `idempotency-key` (platba, přihláška).

### 3.1 Store (rodič)

#### Veřejné (jen publishable key)

**`GET /store/activities/offer`**: nabídka pro `FomChrome/activities.ts` (nahrazuje `GROUPS`, `TERMS`).
Tvar odpovídá `Plan` storefrontu, pole za komentářem „navíc“ jsou nová.
```jsonc
{
  "krouzky": {
    "kind": "weekly", "title": "Skupiny",
    "season": { "code": "2026/27", "registration_open": true },        // navíc
    "groups": [{
      "id": "agrp_01…", "name": "Začátečníci", "age": "6–12 let",
      "days": [2, 3],                       // 0 = pondělí (St, Čt)
      "time": "16:00–17:00",                // víc různých časů → "16:00–17:00 / 17:00–18:00"
      "place": "Písek · ZŠ E. Beneše",
      "price": "od 2 000 Kč / pololetí",
      "free": 4,                            // nejméně volných přes sloty; 0 = jen náhradník; null = bez omezení
      // navíc:
      "slots": [{ "id": "aslot_…", "day": 2, "from": "16:00", "to": "17:00", "free": 4 }],
      "prices": { "1": { "term": 2000, "year": 4000 }, "2": { "term": 3700, "year": 7400 } },
      "coach": "Kuba Hrdina", "level": "začátečníci", "club": "Parkourový kroužek Písek"
    }]
  },
  "tabory": {
    "kind": "dated", "title": "Turnusy",
    "months": [[2027, 7, "Červenec 2027"]],
    "terms": [{
      "id": "acamp_01…", "name": "Parkour camp Štědronín", "short": "T1",
      "from": "2027-07-17", "to": "2027-07-24", "kind": "pobytový", "age": "od 9 let",
      "place": "Štědronín", "price": "7 500 Kč", "free": 34,
      // navíc:
      "state": "prereg",                    // prereg | open | closed
      "price_amount": 7500, "member_price": 7000, "deposit": 1000, "balance_due": "2027-05-31",
      "daily_time": null
    }]
  }
}
```

**`GET /store/activities/offer/{id}`**: detail skupiny nebo tábora pro přihlášku. Totéž co řádek výše a navíc
`description`, `includes`, `required_docs`, `cancellation_tiers`, `tshirt_sizes`, `terms_version`,
`terms_url` (Studio), `info_sections` (jen tábor), `season` (data a názvy pololetí) a `periods`
(`[{key:"h1",label:"1. pololetí 2026/27",from,to}, {key:"h2",…}, {key:"year",…}]`, jen ta, do kterých se ještě dá vstoupit).

**`GET /store/activities/insurers`** → `Insurer[]` (`{code, short, name, amount, how, ownForm}`).

#### Rodič (přihlášený)

**`GET /store/activities/account`**: jediné volání pro `Shell` (nahrazuje `demoAccountData`).
```jsonc
{
  "dataset": {                              // = AccountDataSet, data "YYYY-MM-DD"
    "today": "2026-12-07",
    "household": "Novákovi",                // příjmení rodiče
    "kids": [{
      "id": "achild_…", "first": "Ema", "last": "Nováková", "born": "2017-03-14",
      "color": "#FDF202", "textColor": "#111",
      "group": "Začátečníci 6–12", "level": "Level 2 · Skokan",
      "coach": "Kuba Hrdina", "coachTel": "+420 731 555 210",
      "place": "ZŠ Edvarda Beneše, Mírové nám. 1466, Písek",
      "slots": [{ "d": 3, "from": "16:00", "to": "17:00" }],      // d: 0 = neděle
      "since": "září 2024", "insurer": "111", "insuredNo": "•••• •• 5678",
      "paidTill": "2027-01-31", "plan": "Pololetí",
      "health": "Alergie na pyl", "contacts": [{ "name": "Jana Nováková", "rel": "máma", "tel": "+420…" }],
      "consents": { "photo": true, "alone": false, "share": true },
      "attendance": [1, 1, 0, "o", 1],     // proběhlé tréninky sezóny, chronologicky
      "wantedGroup": null,                  // název skupiny z přihlášky ve stavu submitted / waitlist
      "registrations": [{ "id": "areg_…", "no": "PK-2026-0012", "kind": "club", "state": "confirmed", "group_id": "agrp_…" }]  // navíc
    }],
    "insurers": [/* Insurer[] */],
    "charges": [{
      "no": "P-2027-0018", "kid": "achild_…", "title": "Kurzovné · 2. pololetí 2026/27",
      "sub": "Začátečníci · únor–červen", "amount": 2000, "due": "2027-01-31",
      "paid": null, "method": null, "insurable": true, "extends": "2027-06-30",
      // navíc:
      "vs": "1270000018", "state": "open",
      "spd": "SPD*1.0*ACC:CZ…*AM:2000.00*CC:CZK*X-VS:1270000018*MSG:Kurzovne Ema",
      "doc": null                           // id dokladu po zaplacení
    }],
    "requests": [{ "no": "R-2026-031", "kid": "achild_…", "insurer": "205", "charge": "P-2026-0113",
                   "status": "wait", "date": "2026-11-24", "text": "Formulář nahrán, potvrdíme do 5 pracovních dnů", "doc": null }],
    "registrations": [{                     // tábory (kroužky jsou u dětí)
      "id": "areg_…", "no": "PT-2027-0004", "from": "2027-07-17", "to": "2027-07-24",
      "title": "Parkour camp Štědronín 2027", "place": "Štědronín", "time": null,
      "kid": "achild_…", "status": ["Záloha zaplacena", "w"], "note": "Doplatek 6 500 Kč do 31. 5. 2027",
      "camp": true, "past": false,
      "docs": [{ "id": "adoc_…", "title": "Přihláška" }, { "id": "adoc_…", "title": "Informace pro rodiče" }],
      "charges": ["T-2027-0004A", "T-2027-0004B"]
    }],
    "daysOff": [{ "from": "2026-12-23", "to": "2027-01-03", "label": "Vánoční pauza" }],
    "makeups": [],                          // [později]
    "bank": { "account": "2501267570/2010", "bankName": "Fio banka", "holder": "Family of move, z.s." },
    "club": { "name": "Family of move, z.s.", "ico": "06262112", "city": "Písek", "signer": "…" }
  },
  "state": {                                // = Changes z useArea, ale ze serveru
    "excused": ["achild_…-2026-12-09"],    // `${kidId}-${YYYY-MM-DD}`, jako Session.id ve storefrontu
    "booked": {}, "credits": {}, "joined": [], "done": [],
    "notif": { "remind": true, "sms": false, "pay": true, "camps": true, "news": false }
  }
}
```
Rodič bez dětí dostane prázdná pole, ne 404. Stavy tábora → `status`:
- `prereg` → `["Předregistrace","w"]` (note „Zatím neplaťte, ozveme se.“)
- `waitlist` → `["Náhradník (3.)","w"]`
- `confirmed` bez zaplacené zálohy → `["Čeká na zálohu","w"]`
- záloha zaplacena → `["Záloha zaplacena","w"]`
- vše zaplaceno → `["Přihlášeno",""]`
- `cancel_requested` → `["Žádost o zrušení","w"]`, `cancelled` → `["Zrušeno","n"]`
- po skončení → `["Proběhlo","n"]`, `past: true`

**Děti**
- `POST /store/activities/children`: tělo `{first, last, born:"YYYY-MM-DD", insurer, health?, contacts?:[{name,rel,tel}], consents?:{photo,alone,share}}` (KidSheet). Kontroluje věk 3–18, jméno a příjmení. → `{kid: Kid}`.
- `PATCH /store/activities/children/{id}`: stejná pole, částečně → `{kid}`.
- `PUT /store/activities/children/{id}/consents`: `{photo?, alone?, share?}` → `{kid}` (+ řádek do `consents_log`).
- `DELETE /store/activities/children/{id}`: jen bez přihlášek a předpisů, jinak 409.

**Přihlášky**
- `POST /store/activities/registrations`. Kroužek:
  ```json
  { "kind": "club", "child_id": "achild_…", "group_id": "agrp_…", "slot_ids": ["aslot_…"],
    "plan": "term", "period": "h2", "note": "", "terms_version": "2026-09-01",
    "consents": { "photo": true, "alone": false, "share": true } }
  ```
  Tábor:
  ```json
  { "kind": "camp", "child_id": "achild_…", "camp_id": "acamp_…", "terms_version": "…",
    "application": { "…": "§3.3" }, "insured_no": "1703145678" }
  ```
  Odpověď `201 {registration: {id, no, kind, state, waitlist_pos}, charges: Charge[], documents: [{id,title}]}`.
  Logika:
  - **Kroužek:** kapacita přes vybrané sloty pod `FOR UPDATE` na skupině. Plno a `waitlist` → `waitlist`.
    Jinak `auto_confirm` ? `confirmed` (+ předpis) : `submitted`. Cena je `prices[počet slotů][plan]`.
    `period`: `h1`/`h2` u `term`, `year` u `year` (rok jde jen do konce H1, v H2 jen `term`).
    Nástup v průběhu pololetí = plná cena (O2).
  - **Tábor:** věk k `starts_on` v mezích, tábor ve stavu `prereg` nebo `open`. Obsazenost =
    `confirmed + prereg + cancel_requested`. Stav `prereg` → přihláška `prereg` bez předpisu.
    Stav `open` → `confirmed` + předpis zálohy (je-li `deposit_minor` a dnes ≤ `full_payment_after`,
    splatnost dnes + `deposit_due_days`), jinak předpis celé částky. Plno → `waitlist`.
    Cena: `member_price_minor`, když má dítě v aktuální sezóně potvrzený kroužek, jinak `price_minor`.
  - **Vždy:** PDF přihlášky (`club_registration` / `camp_application`) do `act_document`, e-mail
    `act-registration-received` (nebo `act-registration-confirmed` / `act-waitlisted`), upozornění správci
    (`merchant-notification`, `kind: "activities.registration"`). Souhlasy z těla se propíšou k dítěti.
- `POST /store/activities/registrations/{id}/cancel`: `{reason}` → `cancel_requested` (rozhodne správce), e-mail správci → `{registration}`.

**Omluvy** (Tréninky v účtu)
- `POST /store/activities/excuses`: `{child_id, date}` → zapíše `excused` / `parent` na trénink dítěte v ten den.
  Žádný trénink = 404, trénink už začal = 409. → `{excused: string[]}`.
- `DELETE /store/activities/excuses/{child_id}/{date}` → `{excused}` (jen `source=parent` a před začátkem).

**Platby**
- `POST /store/activities/payments`: `{charges: ["P-2027-0018"], method: "card"|"wallet", country_code: "cz"}`.
  Všechny předpisy musí patřit rodiči a být `open`. Založí `act_payment`, zavolá ComGate (§5) →
  `{payment_id, redirect_url}`. Storefront přesměruje.
- `GET /store/activities/payments/{id}` → `{id, state: "created"|"pending"|"paid"|"cancelled"|"failed", charges: ["…"], amount}`.
  Když je platba `pending`, Rust se zeptá ComGate (`details`) a stav dorovná. Návratová adresa je
  `{STOREFRONT_PUBLIC_URL}/{cc}/account/platby?platba={payment_id}`.

**Dokumenty**
- `GET /store/activities/documents/{id}` → `{url, filename}` (podepsaný odkaz na 5 min, `private_files::sign_value`). Jen vlastník.
- `GET /store/activities/statements/{year}` → `{url}`, výpis plateb za rok **[později]**.

**Pojišťovny**
- `POST /store/activities/insurance-requests`: JSON `{child_id, insurer, charges:["P-…"], mode:"pdf"}`,
  nebo `multipart/form-data` (`payload` = JSON, `file` = PDF/JPG/PNG do 10 MB) s `mode:"form"`.
  `pdf`: předpisy musí být zaplacené a `insurable`, hned vznikne PDF `insurance_confirmation` a `status: "done"`.
  `form`: uloží soubor, `status: "wait"`, e-mail správci. → `{request: InsuranceRequest, doc?: {id}}`.
- `POST /store/activities/insurance-requests/{no}/email`: pošle hotové potvrzení rodiči e-mailem (`act-insurance-confirmation`).

**Nastavení**
- `PUT /store/activities/notifications`: `{remind?, sms?, pay?, camps?, news?}` (ukládá se do `customer.metadata.activities_notif`) → `{notif}`.

**Webhook**
- `POST /hooks/activities/comgate`: notifikace obchodníka aktivit. Z těla se bere jen `transId`. Stav se ověří
  přes `Client::details(trans_id)` s konfigurací aktivit. `PAID` → zaplatit (§5). Idempotentní. Odpověď `200 code=0&message=OK`.

### 3.2 Admin (Studio), `/admin/activities/*`

Sloupec **T** = smí i trenér, jen u svých skupin a táborů. Ostatní routy jen owner/admin.
Seznamy berou `?limit=50&offset=0` a vrací `{items: [...], count}`. Detail vrací objekt, zápis změněný objekt.

**Přehled**
| T | Metoda a cesta | Tělo / odpověď |
|---|---|---|
| T | `GET /admin/activities/me` | `{role:"manager"|"coach", staff?: {id,name}, groups:[{id,name}], camps:[{id,title}]}`; podle toho Studio skládá menu |
| | `GET /admin/activities/overview` | `{to_confirm, waitlist, overdue_count, overdue_amount, open_insurance, unclosed_sessions, cancel_requests, camps:[{id,title,taken,capacity,deposit_paid,fully_paid}]}` |

**Sezóny, volna, nastavení, trenéři**
| T | Metoda a cesta | Tělo / odpověď |
|---|---|---|
| | `GET/POST /admin/activities/seasons`, `PATCH /admin/activities/seasons/{id}` | pole `act_season` |
| | `GET/POST /admin/activities/closures`, `DELETE /admin/activities/closures/{id}` | `{from_on,to_on,label,group_id?}` → přepočet tréninků (zrušené dostanou `cancelled`, e-mail `act-session-cancelled` jen do 14 dní dopředu) |
| | `GET/PUT /admin/activities/settings` | pole `act_settings` |
| | `GET/POST /admin/activities/staff`, `PATCH/DELETE /admin/activities/staff/{id}` | `{email,name,phone,qualification,active}` |

**Kroužky a skupiny**
| T | Metoda a cesta | Tělo / odpověď |
|---|---|---|
| | `GET/POST /admin/activities/clubs`, `PATCH/DELETE /admin/activities/clubs/{id}` | `{title,key,description,prices,insurable,terms_version}` |
| T | `GET /admin/activities/groups?season_id=&club_id=` | řádek `{id,club_id,club,name,level,age_label,venue_short,state,capacity,slots:[{id,weekday,from,to,taken,free}],staff:[{id,name,role}],taken,waiting,submitted,paid_count,unpaid_count}` |
| T | `GET /admin/activities/groups/{id}` | detail + `children:[ChildRow]` (níž) |
| | `POST /admin/activities/groups`, `PATCH/DELETE /admin/activities/groups/{id}` | `{club_id,season_id,name,level,age_label,age_min,age_max,venue_name,venue_short,capacity,auto_confirm,waitlist,public,state,checklist,slots:[{id?,weekday,from,to}],staff:[{staff_id,role}]}`; změna slotů → přegenerovat budoucí tréninky |
| T | `POST /admin/activities/groups/{id}/message` | `{subject,text}` → e-mail `act-message` rodičům všech potvrzených dětí → `{sent}` |

**Tábory**
| T | Metoda a cesta | Tělo / odpověď |
|---|---|---|
| T | `GET /admin/activities/camps` | `{id,title,kind,starts_on,ends_on,state,capacity,taken,waiting,prereg,deposit_paid,fully_paid,unpaid_amount}` |
| T | `GET /admin/activities/camps/{id}` | detail + `children:[ChildRow + {registration_no, application, docs_status}]` |
| | `POST /admin/activities/camps`, `PATCH/DELETE /admin/activities/camps/{id}` | pole `act_camp` |
| | `POST /admin/activities/camps/{id}/open-payments` | `prereg` → `open`. Všem přihláškám `prereg` (v pořadí přihlášení, do kapacity) `confirmed` + předpis zálohy nebo celé částky + e-mail `act-registration-confirmed`; nad kapacitu `waitlist` → `{confirmed, waitlisted}` |
| T | `POST /admin/activities/camps/{id}/message` | `{subject,text}` |

**Přihlášky**
| T | Metoda a cesta | Tělo / odpověď |
|---|---|---|
| T | `GET /admin/activities/registrations?kind=&state=&group_id=&camp_id=&q=` | řádek `{id,no,kind,state,waitlist_pos,created_at,child:{id,name,age},parent:{name,email,phone},group?:{id,name},slots?:[…],camp?:{id,title},plan,price,paid:"none"|"deposit"|"full"|"partial",open_amount}` |
| T | `GET /admin/activities/registrations/{id}` | + `application`, `charges[]`, `documents[]`, `insured_no` (jen manager) |
| | `POST /admin/activities/registrations/{id}/confirm` | `{group_id?, slot_ids?, plan?, period?}` → `confirmed`, předpis, e-mail `act-registration-confirmed` |
| | `POST /admin/activities/registrations/{id}/waitlist` | → `waitlist` |
| | `POST /admin/activities/registrations/{id}/offer-spot` | náhradník → `confirmed` + předpis (v1 bez lhůty na přijetí; e-mail `act-registration-confirmed` s `spot_offered: true`) |
| | `GET /admin/activities/registrations/{id}/cancel-preview` | `{days_before, fee_percent, paid_minor, fee_minor, refund_minor}` z `cancellation_tiers` |
| | `POST /admin/activities/registrations/{id}/cancel` | `{reason, fee_percent?, refund?: boolean, notify: true}` → `cancelled`, otevřené předpisy `void`, s `refund` vratka zaplaceného minus poplatek (ComGate nebo ručně), e-mail `act-registration-cancelled` → `{registration, refunded_minor, fee_minor}` |
| | `PATCH /admin/activities/registrations/{id}` | `{note_internal, renew, slot_ids, group_id}` |

**Děti**. `ChildRow` = `{id,name,first,last,born,age,parent:{name,email,phone},contacts,health,insurer,level,consents:{photo,alone,share},unpaid:boolean,attendance_pct}`.
| T | Metoda a cesta | Tělo / odpověď |
|---|---|---|
| T | `GET /admin/activities/children/{id}` | ChildRow + přihlášky; když čte trenér, audit `health.read` |
| T | `PATCH /admin/activities/children/{id}` | trenér jen `{level}`, manager i ostatní pole |

**Tréninky, docházka, checklist** (telefon trenéra)
| T | Metoda a cesta | Tělo / odpověď |
|---|---|---|
| T | `GET /admin/activities/sessions?from=&to=&group_id=&mine=1` | `{items:[{id,group_id,group,date,from,to,place,state,closed:boolean,expected,present,absent,excused,checklist_done,checklist_total}]}`; trenér vidí jen své |
| T | `GET /admin/activities/sessions/{id}` | `{session:{…}, children:[{child_id,name,age,status:"present"|"absent"|"excused"|null,excused_by_parent,unpaid,health_flag,health,contacts,consents:{photo,alone},role:"regular"|"guest"}], checklist:[{id,label,done,by,at}]}` |
| T | `PUT /admin/activities/sessions/{id}/attendance` | `{marks:[{child_id,status}]}` (dávka, idempotentní, poslední zápis vyhrává) → detail tréninku |
| T | `PUT /admin/activities/sessions/{id}/checklist` | `{items:[{id,done}], note?}` → detail tréninku |
| T | `POST /admin/activities/sessions/{id}/close` | kdo očekávaný nemá záznam → `absent`; `state=held`, `closed_at` → detail tréninku |
| T | `POST /admin/activities/sessions/{id}/cancel` | `{reason, notify:true}` → `cancelled`, e-mail `act-session-cancelled` |
| | `POST /admin/activities/sessions` | mimořádný trénink `{group_id,on_date,from,to}` |
| T | `GET /admin/activities/groups/{id}/attendance?period=h1` | mřížka `{dates:["2026-09-23",…], rows:[{child_id,name,marks:["present"|"absent"|"excused"|null,…]}]}` |

**Doklady a exporty**. Všechno vrací `{url, filename}` (podepsaný odkaz). PDF se vyrobí a uloží při prvním volání.
Binární data tak neprochází proxy Studia.
| T | Metoda a cesta | Tělo / odpověď |
|---|---|---|
| T | `POST /admin/activities/groups/{id}/attendance-sheet` | `{period:"h1"|"h2"|"month", month?:"2026-10"}` → prezenční listina |
| T | `POST /admin/activities/sessions/{id}/attendance-sheet` | listina jednoho tréninku (k podpisu) |
| T | `POST /admin/activities/sessions/{id}/checklist-pdf` | checklist tréninku |
| T | `POST /admin/activities/camps/{id}/roster` | seznam účastníků pro vedoucí **[později, v1 jen CSV níž]** |
| T | `GET /admin/activities/documents/{id}` | `{url}` libovolného dokladu (trenér jen u svých skupin) |
| | `POST /admin/activities/registrations/{id}/documents/regenerate` | `{kind}` → nové PDF z aktuálních dat (nová verze, stará zůstává) |
| | `GET /admin/activities/exports/registrations.csv?kind=&group_id=&camp_id=` | `{url}` (CSV v soukromém úložišti, UTF-8 s BOM, oddělovač `;`) |
| | `GET /admin/activities/exports/attendance.csv?group_id=&period=` | `{url}` |
| | `GET /admin/activities/exports/payments.csv?year=` | `{url}` pro účetní |

**Peníze**
| T | Metoda a cesta | Tělo / odpověď |
|---|---|---|
| | `GET /admin/activities/charges?state=open&overdue=1&customer_id=&child_id=&q=` | `{no,vs,kind,title,subtitle,child,parent,amount,amount_minor,due_on,state,paid_at,paid_method,overdue_days,reminders}` |
| | `POST /admin/activities/charges` | ruční předpis `{customer_id, child_id?, registration_id?, title, subtitle?, amount_minor, due_on, insurable, covers_to?}` |
| | `PATCH /admin/activities/charges/{no}` | jen `open`: `{amount_minor?, due_on?, title?}` |
| | `POST /admin/activities/charges/{no}/mark-paid` | `{method:"transfer"|"cash", paid_on}` → doklad + e-mail `act-payment-received` |
| | `POST /admin/activities/charges/{no}/void` | `{reason}` |
| | `POST /admin/activities/charges/{no}/remind` | e-mail `act-payment-reminder` (`variant:"manual"`) |
| | `GET /admin/activities/payments?state=&from=&to=` | platby ComGate i ruční |
| | `POST /admin/activities/payments/{id}/refund` | `{amount_minor, reason, charge_no?}` → ComGate `refund.json` (karta), nebo `manual` (převod pošle správce sám) |

**Pojišťovny**
| T | Metoda a cesta | Tělo / odpověď |
|---|---|---|
| | `GET /admin/activities/insurance-requests?status=wait` | `{no,child,parent,insurer,charges,mode,status,date,form_url?}` |
| | `POST /admin/activities/insurance-requests/{no}/issue` | multipart (`file` = potvrzený formulář), nebo JSON `{generate:true}` → `done`, e-mail rodiči |
| | `POST /admin/activities/insurance-requests/{no}/reject` | `{reason}` |
| | `GET /admin/activities/insurers/summary?year=2026` | po pojišťovnách: `{code,short,children:[{child,born,paid_total,charges:[no],request_status}],count,paid_total}` (seznam pro pojišťovny) |
| | `GET /admin/activities/exports/insurers.csv?year=` | `{url}` |
| | `GET /admin/activities/insurers`, `PUT /admin/activities/insurers/{code}` | číselník a částky |

**Ruční spuštění jobu**: `POST /admin/activities/jobs/{name}` (jen manager) → `{outcome}` (přes `jobs::run_now`).

### 3.3 Přihláška tábora: `application` (zmrazená v `act_registration.application`)
```jsonc
{
  "child":   { "first": "Ema", "last": "Nováková", "born": "2017-03-14", "address": "Budějovická 12, 397 01 Písek",
               "insurer": "111", "swimmer": "yes" /* yes | partly | no */, "tshirt": "134" },
  "parents": [{ "name": "Jana Nováková", "phone": "+420…", "email": "…", "address": "…" },
              { "name": "Petr Novák", "phone": "+420…", "email": null }],
  "contacts": [{ "name": "Babička", "rel": "babička", "tel": "+420…" }],       // v nouzi, mimo rodiče
  "pickup":  { "alone": false, "persons": [{ "name": "Petr Novák", "rel": "táta" }] },   // jen příměstský
  "health":  { "allergies": "pyl", "medication": "Zyrtec 1× denně", "restrictions": "", "diet": "bez laktózy", "note": "" },
  "consents": { "terms": true, "health_processing": true, "photo": true, "share": true },
  "note": "Chce být na chatce s Aničkou."
}
```
Povinné: dítě (jméno, datum narození, pojišťovna, plavec, tričko), aspoň jeden rodič s telefonem,
`consents.terms` a `consents.health_processing`. Storefront formulář předvyplní z účtu (rodič z `customer`, dítě z `act_child`).

---

## 4. PDF (storefront, `storefront/src/lib/pdf/activity-*.ts`)

Volání: `POST /api/internal/pdf/render` `{document, input}` (Bearer `SERVICE_PAIR_SECRET`) → `application/pdf`.
Typy níž přibudou do unie `document` v `render.ts`. Písmo s diakritikou jako u dosavadních dokladů,
A4 na výšku (prezenční listina na šířku), vzhled FOM (černá, žlutá `#FDF202`), žádné obrázky z webu.
Všechny texty přijdou z Rustu už naformátované (data `14. 3. 2017`, částky `2 000 Kč`).
Společný blok `org`: `{name, ico, address, registry, email, phone, web, bank_account, vat_note, signer_name, signer_role}`.

| document | Co to je | `input` |
|---|---|---|
| `activity-club-registration` | Přihláška na kroužek (náhrada papírové „Závazné přihlášky“) | `{org, number, created_on, season:"2026/27", club, group:{name, age, place, schedule:["St 16:00–17:00"]}, plan:"1. pololetí 2026/27", price:"2 000 Kč", child:{name, born, insurer:"111 · VZP"}, parent:{name, email, phone, address}, contacts:[{name,rel,tel}], health, consents:[{label, value:true}], terms_version, payment:{account, vs, amount, due_on}, signature_line:true}` |
| `activity-camp-application` | Přihláška na tábor | `{org, number, created_on, camp:{title, kind:"pobytový", dates:"17.–24. 7. 2027", place, address, daily_time, price, deposit, balance_due_on}, child:{name, born, address, insurer, insured_no, swimmer:"ano", tshirt}, parents:[…], contacts:[…], pickup:{alone, persons}, health:{allergies, medication, restrictions, diet, note}, consents:[{label,value}], documents_to_bring:[{title,note}], cancellation:["14 a méně dní před začátkem: 80 % ceny", …], note, signature_line:true}` |
| `activity-camp-info` | Informace pro rodiče k turnusu | `{org, camp:{…}, child?:"Ema Nováková", sections:[{title, text}], documents_to_bring:[…], contact:{name, phone}}` |
| `activity-attendance-sheet` | Prezenční listina: mřížka děti × data, nebo jeden trénink | `{org, title:"Prezenční listina", group:{name, place, schedule, coach}, period:"1. pololetí 2026/27", mode:"grid"|"session", dates:["23. 9.", …], rows:[{name, born, marks:["✓","–","o",""]}], totals:{sessions, avg_present}, signature:{label:"Podpis trenéra", name}}`. Víc než ~16 sloupců → další strana |
| `activity-checklist` | Checklist tréninku | `{org, group, date:"středa 9. 12. 2026", time, place, coach, items:[{label, done, by, at}], note, attendance:{present, absent, excused, expected}}` |
| `activity-insurance-confirmation` | Potvrzení o úhradě pro zdravotní pojišťovnu (i pro zaměstnavatele) | `{org, number, issued_on, purpose:"insurer"|"employer", layout:"generic"|"vzp", child:{name, born}, insurer:{code, short, name}, activity_type:"kroužek"|"tábor", activity_name, period:"1. 9. 2026 – 31. 1. 2027", payments:[{date, amount, method:"kartou", reference:"VS 1270000018"}], total, coach_qualification, statement:"Potvrzujeme, že…", signature:{name, role}}`. Layout `vzp` má pole podle vzoru VZP „Potvrzení o úhradě pravidelné pohybové/sportovní aktivity“ (druh aktivity jako zaškrtávací pole kroužek / kurz / členství / permanentka / ostatní) |
| `activity-receipt` | Potvrzení o přijetí platby (doklad spolku) | `{org, number:"D-2027-0001", issued_on, payer:{name, email}, items:[{title, subtitle, child, amount}], total, paid_on, method, reference, vat_note}` |
| `activity-infection-free` | Prohlášení o bezinfekčnosti předvyplněné jménem **[později]** | `{org, camp, child:{name, born, address}}` |
| `activity-camp-roster` | Seznam účastníků pro vedoucí **[později]** | `{org, camp, rows:[{name, age, insurer, insured_no, health, contacts, swimmer, pickup, docs}]}` |

Ukládání (Rust): klíč `activities/<kind>/<yyyy>/<document_id>-<sha8>.pdf`, `act_document.facts = input`, `sha256`.
Kdy PDF vzniká: přihláška při podání, doklad po zaplacení (jeden na platbu), potvrzení pro pojišťovnu na žádost,
info k táboru jobem (§7), listiny a checklist na požádání ze Studia.
Když storefront PDF nevykreslí, přihláška i platba projdou, chyba se zaloguje a PDF jde dovyrobit (`regenerate`).

---

## 5. Platby

**Proměnné (Railway, `backend-rs`)**
| název | význam |
|---|---|
| `ACTIVITIES_ENABLED` | `1` = připojit routy a joby aktivit |
| `COMGATE_ACTIVITIES_MERCHANT` | merchant ID obchodníka **aktivit** (spolek) |
| `COMGATE_ACTIVITIES_SECRET` | heslo |
| `COMGATE_ACTIVITIES_TEST` | `1` = testovací platby (`test: true`) |
| `COMGATE_ACTIVITIES_API_URL` | nepovinné (maketa v testech), jinak `comgate::API_URL` |
| `COMGATE_ACTIVITIES_METHODS_CARD`, `COMGATE_ACTIVITIES_METHODS_WALLET` | nepovinné; výchozí výběr metod jako v e-shopu (`store/comgate_methods.rs`: karta = skupina CARD, peněženka = Apple/Google Pay) |
| `STOREFRONT_PUBLIC_URL`, `SERVICE_PAIR_SECRET` | už existují (návrat z brány, PDF, e-maily) |

Bez `COMGATE_ACTIVITIES_*` vrací platba kartou 503 a storefront nabídne jen převod (VS + QR).
V portálu ComGate je potřeba **u obchodníka aktivit** nastavit notifikační URL
`https://<backend>/hooks/activities/comgate`. V e-shopu Keramické zahrady se na to jednou zapomnělo,
patří to do předávacího checklistu.

**Založení** (`POST /store/activities/payments`): `POST /payment.json` přes `comgate::Client{cfg: aktivity}` s tělem
`{price: amount_minor, curr:"CZK", label:"Kurzovné Ema" (≤ 16 znaků), refId: apay_…, method, email, fullName,
country:"CZ", lang:"cs", prepareOnly:true, test, url_paid / url_cancelled / url_pending: návratová adresa}` → `transId`, `redirect`.
Nová platba zruší starší platbu `created` se stejným předpisem.

**Zaplacení** (webhook, návrat i job reconcile volají jednu funkci `settle_payment(trans_id)`, idempotentní pod `FOR UPDATE` na `act_payment`):
1. Ověřit `details()`. Částka a měna musí sedět, jinak zahodit a upozornit vývojáře.
2. `act_payment` → `paid`, každý předpis `paid` (`paid_method`, `payment_id`).
3. **Zaplacená záloha tábora ⇒ vznikne předpis doplatku** (`camp_balance`, cena − záloha, splatnost `balance_due_on`).
4. Doklad `activity-receipt`, e-mail `act-payment-received` s PDF.
5. Stav přihlášky se platbou nemění (`submitted` zůstává, platba nepotvrzuje přijetí). Předpis, který mezitím
   někdo zrušil (`void`), se zapíše jako přeplatek a správce dostane zprávu.

**Převodem**: účet a VS jsou u předpisu (`vs`, `spd`). V1 se páruje ručně: ve Studiu „Zaplaceno převodem“ (`mark-paid`). Fio API **[později]**.

**Vratky**: jen správce (`payments/{id}/refund`). Karta → ComGate `POST /refund.json {transId, amount, curr, refId, test}`,
součet vratek ≤ zaplaceno. Převod → `manual`.

**Záloha a doplatek (tábor)**: záloha `T-yyyy-nnnnA` (splatnost + `deposit_due_days`), doplatek `…B` (vzniká po zaplacení zálohy),
celá platba `T-yyyy-nnnn` (bez zálohy, nebo přihláška po `full_payment_after`). Nezaplacená záloha po splatnosti
se v1 **automaticky neruší**: jdou upomínky a řádek v přehledu, rozhoduje správce.

**Kroužek**: `term` → jeden předpis na pololetí (`covers_from/to` = pololetí), další pololetí vystaví job (§7), když je `renew`.
`year` → jeden předpis na zbytek roku. Splatnost = potvrzení + `payment_due_days`.

---

## 6. E-maily (šablony `storefront/src/lib/email/templates/act-*.tsx`, registr `registry.ts`)

Všechny česky, s `idempotency_key` (v závorce). Odesílá Rust přes `crate::email` (vzor `jobs/courses.rs › send`).
`data` vždy obsahuje `org: {name, email, phone, web}` a `account_url` (`{storefront}/cz/account`).

| šablona | kdy (klíč) | `data` navíc |
|---|---|---|
| `act-registration-received` | kroužek `submitted`, tábor `prereg` (`act-reg:{id}:received`) | `{child, kind, title, group?, schedule?, camp?, prereg:boolean, next:"Trenér se ozve…"}` |
| `act-registration-confirmed` | potvrzeno, i po otevření plateb tábora a nabídce místa (`act-reg:{id}:confirmed`) | `{child, title, schedule?, place, coach?:{name,phone}, starts_on, charges:[{no,title,amount,due_on,vs}], bank:{account,iban}, pay_url, spot_offered?:boolean}` + PDF přihlášky |
| `act-waitlisted` | náhradník (`act-reg:{id}:waitlist`) | `{child, title, position}` |
| `act-registration-cancelled` | zrušeno (`act-reg:{id}:cancelled`) | `{child, title, reason, fee, refund, by:"parent"|"org"}` |
| `act-charge-issued` | nový předpis z jobu (další pololetí, doplatek) (`act-chg:{no}:issued`) | `{child, charge:{no,title,subtitle,amount,due_on,vs,spd}, bank, pay_url}` |
| `act-payment-reminder` | `variant: "before"|"overdue1"|"overdue2"|"manual"` (`act-chg:{no}:{variant}`, u `manual` s časem) | `{charges:[…], total, bank, pay_url}` |
| `act-payment-received` | zaplaceno (`act-pay:{payment_id}:received`, ručně `act-chg:{no}:paid`) | `{items:[{title,child,amount}], total, method, paid_till?, balance?:{amount,due_on}}` + `activity-receipt` |
| `act-camp-info` | info před táborem (`act-camp:{reg_id}:info`) | `{child, camp:{title,dates,place}, sections, documents_to_bring}` + `activity-camp-info` |
| `act-session-cancelled` | trénink odpadá (`act-ses:{session_id}:{customer_id}`) | `{children:[name], group, date, time, reason}` |
| `act-insurance-confirmation` | potvrzení vystaveno (`act-ins:{no}:done`) | `{child, insurer, how}` + PDF |
| `act-insurance-rejected` | (`act-ins:{no}:rejected`) | `{child, insurer, reason}` |
| `act-message` | trenér nebo správce píše skupině (`act-msg:{batch}:{customer_id}`) | `{subject, text, from_name, group_or_camp}` |
| `merchant-notification` (existující) | správci: nová přihláška, žádost o zrušení, formulář pojišťovny, přeplatek | `{kind:"activities.registration"|"activities.cancel_request"|"activities.insurance_form"|"activities.overpaid", title, lines:[…], url}` |
| `act-admin-digest` | denně správci (`act-digest:{date}`) | `{to_confirm, waitlist, overdue:[…], unclosed_sessions:[…], insurance_waiting, cancel_requests}` |

Přílohy jako u kurzů (`jobs::courses::reachable_attachments`): podepsaná URL soukromého souboru.

---

## 7. Joby (`src/activities/jobs.rs`, registrace v `jobs/mod.rs` přes `job!`, jen když `ACTIVITIES_ENABLED=1`)

| job | rozvrh | co dělá |
|---|---|---|
| `act-sessions` | `10 2 * * *` (a po každé změně skupiny nebo volna) | tréninky aktuální sezóny 60 dní dopředu (od `lessons_start_on`, mimo volna), checklist ze šablony; zrušené volnem → `cancelled` |
| `act-payment-reminders` | `0 8 * * *` | předpisy `open`: splatnost za `reminder_days_before` dní → `before`; +3 / +14 dní po splatnosti → `overdue1` / `overdue2`. `before` jen s `notif.pay`, upomínky vždy |
| `act-comgate-reconcile` | `*/10 * * * *` | `act_payment` `created` / `pending` starší 10 min → `details()` → `settle_payment`, nebo `cancelled`; starší 24 h bez transakce → `cancelled` |
| `act-next-term` | `30 2 * * *` | 21 dní před `h2_starts_on`: přihláškám `confirmed`, `plan=term`, `renew`, bez předpisu na H2 → předpis + `act-charge-issued` |
| `act-camp-info` | `0 9 * * *` | `info_send_days_before` dní před táborem: PDF `activity-camp-info` + e-mail všem `confirmed` |
| `act-season-end` | `40 2 * * *` | po `ends_on` sezóny: přihlášky kroužků → `ended`; po konci tábora → `ended` |
| `act-admin-digest` | `0 7 * * *` | souhrn správci (jen když je co hlásit), i tréninky neuzavřené déle než 24 h |
| `act-training-reminder` | **[později]** | den předem rodičům s `notif.remind` |
| `act-purge` | **[později]** | `insured_no` a zdravotní údaje přihlášek po `purge_after` |

Každý job běží pod `pg_try_advisory_lock` (dělá to `jobs::scheduler::run_locked`). E-maily jen s klíčem,
takže dvojí běh pošle jeden e-mail.

---

## 8. Seed FOM (`backend-rs/tools/activities-seed-fom.sql`, pouští se ručně, ne v migraci)

- `act_settings`: Family of move, z.s., Otavská 1072, 397 01 Písek, IČ 06262112, L 7340 u KS v Českých Budějovicích,
  neplátce DPH, Fio 2501267570/2010, info@familyofmove.cz. Checklist: Kontrola prostoru a překážek · Dopadové plochy a žíněnky ·
  Lékárnička na místě · Rozcvička · Docházka zapsaná · Úklid a zamčení.
- Sezóna `2026/27`: 1. 9. 2026 – 30. 6. 2027, H1 1. 9. – 31. 1., H2 1. 2. – 30. 6., `lessons_start_on` 23. 9. 2026, `current`.
- Kroužek „Parkourový kroužek Písek“, ceník 1× týdně 2000 / 4000 Kč, 2× týdně 3700 / 7400 Kč (pololetí / rok).
- Skupiny v ZŠ Edvarda Beneše a MŠ Písek, Mírové nám. 1466: **Začátečníci** St 16–17 a Čt 16–17, **Pokročilí** St 17–18 a Čt 17–18. Kapacita 12 (O7).
- Tábory: **Parkour camp Štědronín 2027**, 17.–24. 7. 2027, pobytový, od 9 let, 7 500 Kč, kapacita 34, stav `prereg`,
  storno 14 / 7 / 3 dny → 80 / 60 / 30 %. **Příměstský tábor Písek 2027** jako `draft` (2026: 6.–10. 7., od 8 let, 4 500 Kč, 8:00–16:00).
- Pojišťovny 2026 (§1.6). Trenéři: 4 členové spolku, e-maily dodá Matěj.
- Zkušební rodina „Novákovi“ podle `demoData.ts` jen do lokální DB (`tools/activities-seed-demo.sql`), ke kontrole tvaru API proti UI.

---

## 9. Rozdělení práce (4 nezávislé balíky)

Rozhraní mezi balíky je **jen tento dokument**: JSON v §3, vstupy PDF v §4, šablony e-mailů v §6.
Každý balík staví proti příkladům odsud a A je pak nahradí živým API. Nikdo nemění, co patří jinému balíku.
Nic se necommituje bez pokynu Matěje.

### A) Rust modul: `fom-web+eshop/backend-rs`
- **Soubory:** `migrations/0003_activities.sql`, `src/migrate.rs` (řádek v `MIGRATIONS`), `src/activities/{mod.rs, auth.rs, model.rs, store.rs, admin.rs, pay.rs, docs.rs, mail.rs, jobs.rs}`.
  `model.rs` drží čisté výpočty: ceny, VS, SPD, dny v týdnu, generátor tréninků, storno.
  Dále napojení routerů tam, kde se skládají `store` a `admin` routy (jen při `ACTIVITIES_ENABLED=1`), `jobs/mod.rs`,
  `provoz/env.rs` (druhá `comgate::Config` z `COMGATE_ACTIVITIES_*`), `auth/context.rs` (vytáhnout ověření tokenu Studia do sdílené funkce, chování `studio_context` beze změny),
  `tools/activities-seed-fom.sql` a `tools/activities-seed-demo.sql`.
- **Hotovo, když:** projde `cargo build` a `cargo test`. Jednotkové testy: ceník, VS do 10 číslic a jedinečný, SPD,
  převod dnů (0 = neděle / 0 = pondělí / ISO), tréninky přes volna a přechod času, storno na hranách dní, kapacita.
  Integrační proti lokálnímu Postgresu s maketou ComGate (`integrations/mock.rs`): přihláška → předpis → platba →
  webhook dvakrát → jeden doklad a jeden e-mail. Trenér nevidí cizí skupinu (404), `member` bez `act_staff` dostane 403,
  `member` na `/admin/orders` dostane 401/403. `GET /store/activities/account` nad demo seedem má tvar podle §3.1.
- **Pořadí, aby C a D mohli brzy na živé API:** 1) migrace, seed, `GET offer`, `GET account`, děti; 2) přihlášky a předpisy;
  3) platby, webhook, doklady; 4) admin: skupiny, tábory, přihlášky, tréninky, docházka, checklist; 5) PDF exporty, pojišťovny, joby, e-maily.
- **Od B nepotřebuje nic ke kompilaci.** PDF a e-maily se ověří, až B zaregistruje typy. Do té doby `render_pdf` vrátí chybu,
  ta se zaloguje a přihláška projde bez PDF.

### B) Storefront PDF a e-maily: `fom-web+eshop/storefront/src/lib/{pdf,email}`
- **Soubory:** `lib/pdf/activity-*.ts` (7 typů v1 z §4), typy vstupů v `lib/pdf/types.ts`, větve v `lib/pdf/render.ts`;
  `lib/email/templates/act-*.tsx` (13 šablon z §6, každá s ukázkovými daty jako `preview`), řádky v `lib/email/registry.ts`,
  předměty a texty v `subjects.ts` / `copy.ts` podle vzoru `course-*`. Ukázkové vstupy `lib/pdf/__fixtures__/activity-*.json` = příklady z §4.
- **Hotovo, když:** projde `npx tsc --noEmit`, každý fixture přes `POST /api/internal/pdf/render` dá PDF (diakritika,
  zalomení dlouhých jmen, víc stran u listiny) a každá šablona se vykreslí v náhledu (`/api/internal/email/render`).
- **Rozhraní:** bere jen `input` a `data` z §4 a §6. Nesahá na Rust ani na účet.

### C) Studio: `valecms` (agent ValeCMS)
- **Obrazovky** (E-shop → skupina „Aktivity“; nahrazují ukázku `Clubs` v `views/shop/Sell.jsx` a `demo.js`):
  1. **Kroužky**: záložky Skupiny (obsazenost slotů, trenér; detail s dětmi, „Napsat rodičům“, prezenční listina, úprava skupiny a slotů) ·
     Přihlášky (Potvrdit / Do náhradníků / Zrušit) · Náhradníci (Nabídnout místo).
  2. **Tábory**: Turnusy (kapacita, zálohy a doplatky, „Otevřít platby“) · Přihlášky (detail s `application`, dokumenty, storno s náhledem poplatku) · Náhradníci.
  3. **Docházka** (první obrazovka trenéra, telefon): Dnes / Týden → trénink → seznam dětí s velkými přepínači ✓ / – (omluvené předvyplněné),
     odznaky (nezaplaceno, zdraví, nesmí odejít sám), checklist, „Uzavřít“, PDF listiny a checklistu. Mřížka docházky skupiny.
  4. **Platby aktivit**: K úhradě / Po splatnosti / Zaplacené; Zaplaceno převodem nebo hotově, Připomenout, Upravit částku, Zrušit předpis, Vratka; export CSV.
  5. **Pojišťovny**: čekající žádosti (náhled nahraného formuláře, Vystavit / Vrátit), souhrn za rok po pojišťovnách + CSV, číselník částek.
  6. **Nastavení aktivit**: Spolek a doklady (`settings`), Sezóny a volna, Kroužky a ceník, Trenéři (`act_staff`), výchozí checklist.
- **Datová vrstva:** soubory pro web `krouzky.js` / `tabory.js` (+ `dochazka.js`, `platby-aktivit.js`) mapují pojmenované akce
  na `/api/cms/shop/admin/activities/...` (cesty a tvary z §3.2). Ukázková data mají stejný tvar pro režim bez obchodu.
  Menu podle `GET /admin/activities/me`: `coach` vidí jen Docházku a své skupiny a tábory (jen pro čtení).
- **Přihlášení:** existující token Studia (§2.2), žádná nová role. Trenéři se spravují přes API (`act_staff`).
- **Hotovo, když:** obrazovky běží nad ukázkovými daty i nad živým API (lokální backend A) a trenér (`member` s `act_staff`)
  se přihlásí na telefonu a zapíše docházku. Po přidání `*.module.scss` je puštěný `scripts/generate-style-index.mjs`.

### D) Storefront FOM, napojení účtu a nabídky: `fom-web+eshop/storefront/src`
- **Data:** `lib/data/activities.ts` (server, `sdk.client.fetch` s publishable key a cookie zákazníka): `getOffer`, `getOfferDetail`,
  `getAccount`, `addChild`, `updateChild`, `setConsents`, `register`, `cancelRegistration`, `excuse`, `unexcuse`, `pay`,
  `paymentState`, `documentUrl`, `insuranceRequest`, `setNotifications`. Převod `"YYYY-MM-DD"` → `Date` (`D()`). Částky už jsou v Kč.
- **Účet:** `modules/account/FomAccount/Shell.tsx` + `account/layout.tsx` — skutečný účet bere `dataset` a `state` z `GET account`
  (ukázka přes `NEXT_PUBLIC_DEMO` zůstává beze změny). `useArea.ts`: akce místo `patch` a localStorage volají API
  (optimisticky, pak `router.refresh()`). `payCharge` → `POST payments` → `location.href = redirect_url`; návrat
  `/account/platby?platba=` → `GET payments/{id}` → toast. `download(what)` → `GET documents/{id}` → otevřít `url`.
  `payments/index.tsx` bere `vs` a QR ze `spd`. `insurance/index.tsx` → `POST insurance-requests` (multipart u formuláře).
  `KidSheet` → `POST/PATCH children`, výběr skupiny z `getOffer()` místo `demoData.GROUPS`.
  `orders/index.tsx` (Tábory a akce) → `registrations` z API, tlačítko „Dokumenty“ = `docs[]`.
- **Typy:** `types.ts` dostane jen nepovinná pole navíc (`Charge.vs/spd/state/doc`, `InsuranceRequest.doc`,
  `Registration.no/docs/charges`, `Kid.registrations`).
- **Nabídka a přihláška:** `FomChrome/activities.ts` bere rozvrh (`plan.groups`, `plan.terms`) z `GET offer`, texty karet zůstávají.
  „Přihlásit“ v `ActivityDialog` vede na novou stránku **`/account/prihlaska/[id]`** (nepřihlášeného pošle na přihlášení nebo registraci a zpět).
  Kroužek: výběr dítěte (nebo přidat nové), slotů (1× / 2× týdně), plánu a období, souhlasy, souhrn ceny → odeslat → „Zaplatit hned“ / „Převodem“.
  Tábor: dítě, formulář §3.3 předvyplněný z účtu, číslo pojištěnce, souhlasy, storno podmínky → odeslat → záloha.
  Plno → „Přihlásit jako náhradník“. Stav `prereg` → „Předběžně přihlásit (zatím neplatíte)“.
- **Hotovo, když:** projde `npx tsc --noEmit` a průchod proti lokálnímu backendu A: nový účet → přidat dítě → přihláška
  kroužku → zaplatit (maketa) → doklad ke stažení; přihláška tábora → záloha → doplatek v Platbách; ukázkový režim beze změny.

### Mimo v1 (výslovně)
Zkušební lekce, náhrady a kredity, akce a jamy, workshopy (dál přes kontaktní formulář), párování převodů z Fio,
sourozenecká sleva, druhý rodič s vlastním přihlášením, SMS, roční výpis plateb, šifrování a GDPR výmaz,
offline docházka (Studio online stačí), převod kurzů Keramické zahrady na tento modul.
FOM nemá výrobu na zakázku ani poškozené kusy.

---

## 10. Bezpečnost a soukromí (minimum v1)
- Zdravotní údaje a kontakty vidí rodič, správce a trenér **jen svých** dětí. Čtení trenérem jde do `act_audit`.
- `insured_no` jen v detailu přihlášky pro správce a v PDF přihlášky; v seznamech nikdy.
- Soukromé soubory jen přes podepsané odkazy (5 min), nikdy v Médiích Studia.
- Ceny, kapacity a stavy vždy počítá server. Tělo od rodiče nese jen volby.

## 11. Pasti
- Tři konvence dne v týdnu (R9). Testovat převod oběma směry.
- Kapacita pod `SELECT … FOR UPDATE` na skupině nebo táboře (dvě přihlášky na poslední místo).
- Notifikace ComGate je jen upozornění, rozhoduje `details()`. `refId` (`apay_…`) musí být jedinečné.
- Jeden předpis nesmí být ve dvou běžících platbách.
- Git Bash přepisuje argumenty začínající `/` (`MSYS_NO_PATHCONV=1`).

## 12. Otevřené otázky pro Matěje a spolek (v1 má výchozí stav, změní se v nastavení)
| # | Otázka | Výchozí v1 |
|---|---|---|
| O1 | Storno táborů „2 týdny – 80 %“: je to poplatek, nebo vratka? Co platí víc než 2 týdny předem? Jaká je záloha (web 1000 Kč, demo 2000 Kč)? | `fee_percent` = poplatek; víc než 14 dní 0 %; záloha 1000 Kč; vždy rozhoduje správce |
| O2 | Nástup do kroužku v půli pololetí: plná cena, nebo poměrná? | plná, správce může předpis upravit |
| O3 | Vybírá se členský příspěvek spolku? | ne (ruční předpis jde) |
| O4 | Kolik je sleva člena kroužku na tábor? Sourozenecká sleva? | `member_price_minor` ve Studiu; sourozenci později |
| O5 | Má spolek smlouvu s ComGate (merchant ID, testovací přístup)? | bez ní jen převod |
| O6 | Kdo podepisuje potvrzení? Smí se použít sken podpisu a razítka? | jméno tištěné, bez obrázku |
| O7 | Kapacita skupin, e-maily 4 trenérů, smí trenéři vidět zdraví a telefony? | 12 na slot; ano, s auditem |
| O8 | Chtějí do přihlášky tábora číslo pojištěnce? | ano, jen u tábora, maže se po 6 měsících |
| O9 | Stávající členové 2026/27: import, nebo se na H2 přihlásí znovu online? | přihlásí se znovu online (import později) |
