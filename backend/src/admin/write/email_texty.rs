//! Administrace → Emaily (`api/admin/email-texty`, `lib/email-texts.ts`):
//!
//! - `GET /admin/email-texty` — všechny e-maily s výchozím zněním (katalog šablon ze služby
//!   obchodu, `GET /api/internal/email/templates`) a s tím, co majitelka přepsala
//!   (`email_texts` v nastavení obchodu), i podoby „Nové objednávky“ (jen náhled),
//! - `POST /admin/email-texty` `{template, values}` — uloží znění jedné šablony (jen známá
//!   pole, neprázdné texty, nejvýš 5000 znaků) přes `setMerchantSettings`.
//!
//! - `POST /admin/email-texty/nahled` `{template, values}` — náhled se vzorovými daty šablony
//!   a právě psaným zněním (kreslí služba obchodu, `POST /api/internal/email/render`); podoby
//!   „Nové objednávky“ a „Ostatní upozornění“ (vzorová objednávka v kódu) → Medusa.
//!
//! Služba obchodu neodpovídá → 503 s hláškou jako Medusa. Katalog si Medusa drží minutu
//! v paměti (`CATALOG_TTL_MS`) — Rust stejně.

use std::{
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

use axum::{
    extract::{Request, State},
    http::StatusCode,
    response::{IntoResponse, Response},
    routing::get,
    Json, Router,
};
use serde_json::{json, Map, Value};

use super::{products::raw, Raw};
use crate::{admin::merchant_settings::parse, error::ApiError, AppState};

pub fn routes(r: Router<Arc<AppState>>) -> Router<Arc<AppState>> {
    r.route("/admin/email-texty", get(read).post(save)).route("/admin/email-texty/nahled", axum::routing::post(preview))
}

/// `EMAIL_TEMPLATE_IDS` (`modules/resend/templates.ts`) — v pořadí výčtu.
const TEMPLATE_IDS: &[&str] = &[
    "order-placed", "user-invited", "password-reset", "email-verification", "variant-restock", "abandoned-cart", "merchant-notification",
    "merchant-daily-summary", "merchant-weekly-summary", "payment-received", "payment-failed", "payment-pending", "payment-refunded",
    "order-shipment", "order-cancelled", "order-processing", "order-preparing", "order-ready", "order-edited", "commission-completed",
    "commission-confirmed", "production-started", "commission-cancelled", "order-refunded", "order-review", "order-ready-pickup",
    "order-delivered", "order-delayed", "welcome", "account-deleted", "return-approved", "newsletter-signup", "newsletter-unsubscribe",
    "newsletter-welcome", "promotional", "bundle-published", "refund-request", "return-rejected", "return-received", "return-resolved",
    "price-drop", "invoice-issued", "contract-resent", "surcharge-notice", "surcharge-confirmed", "commission-message",
    "course-reservation-confirmed", "course-term-cancelled", "course-payment-expired", "course-reminder", "course-waitlist-spot",
    "course-reservation-cancelled", "course-request", "course-message", "commission-inquiry-received", "contact-received",
    "withdrawal-received", "account-inactive", "review-hidden", "parcel-registered", "gift-voucher", "gift-voucher-payment",
    "commission-price-agreed", "loyalty-code",
];

const PRO_MAJITELKU: &[&str] = &["merchant-notification", "merchant-daily-summary", "merchant-weekly-summary", "user-invited"];
const PREDMET_Z_KODU: &[&str] = &["merchant-notification", "merchant-daily-summary", "merchant-weekly-summary"];

/// `EMAIL_CATEGORIES` (klíč, popisek, publikum).
const CATEGORIES: &[(&str, &str, &str)] = &[
    ("objednavka", "Objednávka", "customer"),
    ("doprava", "Doprava a vyzvednutí", "customer"),
    ("platby", "Platby", "customer"),
    ("vraceni", "Vrácení a reklamace", "customer"),
    ("zakazky", "Zakázky", "customer"),
    ("kurzy", "Kurzy", "customer"),
    ("poukazy", "Poukazy a slevy", "customer"),
    ("ucet", "Účet a kontakt", "customer"),
    ("novinky", "Novinky a nabídky", "customer"),
    ("ostatni", "Ostatní", "customer"),
    ("admin-objednavky", "Nové objednávky", "owner"),
    ("admin-zakazky", "Zakázky", "owner"),
    ("admin-souhrny", "Souhrny", "owner"),
    ("admin-ostatni", "Ostatní", "owner"),
];

const KATEGORIE: &[(&str, &str)] = &[
    ("order-placed", "objednavka"), ("order-edited", "objednavka"), ("order-preparing", "objednavka"), ("order-ready", "objednavka"),
    ("order-delayed", "objednavka"), ("order-cancelled", "objednavka"), ("order-review", "objednavka"), ("invoice-issued", "objednavka"),
    ("contract-resent", "objednavka"), ("abandoned-cart", "objednavka"), ("order-shipment", "doprava"), ("order-ready-pickup", "doprava"),
    ("order-delivered", "doprava"), ("parcel-registered", "doprava"), ("payment-received", "platby"), ("payment-failed", "platby"),
    ("payment-pending", "platby"), ("payment-refunded", "vraceni"), ("order-refunded", "vraceni"), ("refund-request", "vraceni"),
    ("withdrawal-received", "vraceni"), ("return-approved", "vraceni"), ("return-rejected", "vraceni"), ("return-received", "vraceni"),
    ("return-resolved", "vraceni"), ("commission-inquiry-received", "zakazky"), ("commission-confirmed", "zakazky"),
    ("commission-price-agreed", "zakazky"), ("order-processing", "zakazky"), ("production-started", "zakazky"),
    ("commission-message", "zakazky"), ("commission-completed", "zakazky"), ("commission-cancelled", "zakazky"),
    ("surcharge-notice", "zakazky"), ("surcharge-confirmed", "zakazky"), ("gift-voucher", "poukazy"), ("gift-voucher-payment", "poukazy"),
    ("loyalty-code", "poukazy"), ("welcome", "ucet"), ("email-verification", "ucet"), ("password-reset", "ucet"),
    ("account-deleted", "ucet"), ("account-inactive", "ucet"), ("review-hidden", "ucet"), ("contact-received", "ucet"),
    ("newsletter-signup", "novinky"), ("newsletter-unsubscribe", "novinky"), ("newsletter-welcome", "novinky"), ("promotional", "novinky"),
    ("bundle-published", "novinky"), ("price-drop", "novinky"), ("variant-restock", "novinky"), ("merchant-daily-summary", "admin-souhrny"),
    ("merchant-weekly-summary", "admin-souhrny"), ("merchant-notification", "admin-ostatni"), ("user-invited", "admin-ostatni"),
];

const KDY: &[(&str, &str)] = &[
    ("merchant-daily-summary", "Každé ráno v 7:05 — včerejší tržby, počet zaplacených objednávek a nedokončené nákupy."),
    ("merchant-weekly-summary", "Každé pondělí ráno — uplynulý týden v číslech a srovnání s týdnem předtím."),
    ("merchant-notification", "Všechna ostatní upozornění — doplatek přijat, štítek připravený, nová žádost o reklamaci, rezervace kurzu, zpráva z kontaktního formuláře a další. Vzhled je stejný, mění se nadpis a text."),
    ("user-invited", "Když někoho pozvete do administrace. Chodí pozvanému, ne vám."),
];

/// `ADMIN_VARIANTS` — (id, název, skupina, kdy, předmět = `props.title`).
const ADMIN_VARIANTS: &[(&str, &str, &str, &str, &str)] = &[
    ("merchant-notification#zaplacena", "Nová zaplacená objednávka", "admin-objednavky",
     "Online platba přes ComGate (karta, Apple Pay, Google Pay, bankovní tlačítko). Objednávka vznikne až ve chvíli, kdy ComGate sám potvrdí, že je zaplaceno — peníze tedy dorazily. Stejně přijde i objednávka za 0 Kč (celá zaplacená poukazem).",
     "Nová zaplacená objednávka #1042"),
    ("merchant-notification#dobirka", "Nová objednávka — platba při převzetí (dobírka)", "admin-objednavky",
     "Zákazník platí dobírkou. Zatím nic nezaplatil — peníze vybere Česká pošta při doručení a pošle je dál.",
     "Nová objednávka #1043 — platba při převzetí"),
    ("merchant-notification#odber", "Nová objednávka — platba při převzetí (osobní odběr)", "admin-objednavky",
     "Zákazník si objednávku vyzvedne v provozovně a zaplatí na místě. Zatím nic nezaplatil — po zaplacení klikněte u objednávky na „Objednávka zaplacena“, tím se vystaví faktura.",
     "Nová objednávka #1044 — platba při převzetí"),
    ("merchant-notification#z-poptavky", "Objednávka z poptávky — založená", "admin-objednavky",
     "Objednávku jste sama založila z poptávky zakázky. Zadání znáte, proto jen tenhle jeden e-mail.",
     "Objednávka #1048 z poptávky — založená"),
    ("merchant-notification#zakazka-cela", "Nová zakázka — zaplacená celá", "admin-zakazky",
     "Zakázka je zaplacená celá přes ComGate. Spolu s ní přijde i „přečtěte si zadání“.",
     "Nová zakázka #1045 — zaplacená celá"),
    ("merchant-notification#zakazka-zaloha", "Nová zakázka — zaplacená záloha", "admin-zakazky",
     "Zákazník zaplatil přes ComGate zálohu, zbytek doplatí později (výzvu k doplacení pošlete z objednávky). Spolu s ní přijde i „přečtěte si zadání“.",
     "Nová zakázka #1046 — zaplacená záloha 1 125 Kč"),
    ("merchant-notification#zakazka-cena-po-domluve", "Nová zakázka — cena po domluvě", "admin-zakazky",
     "Zakázka s cenou po domluvě — nic se zatím neplatilo. Cenu nastavíte u objednávky a zákazníkovi pošlete e-mail k zaplacení.",
     "Nová zakázka #1047 — cena po domluvě"),
    ("merchant-notification#zakazka-zadani", "Nová zakázka — přečtěte si zadání", "admin-zakazky",
     "Ke každé nové zakázce (vedle e-mailu o platbě) — zadání a fotky od zákazníka najdete v Zakázkách.",
     "Nová zakázka #1046 — přečtěte si zadání"),
];

const POPISKY: &[(&str, &str)] = &[
    ("preview", "Text v náhledu schránky (pod předmětem)"), ("eyebrow", "Malý nadpis nahoře"), ("title", "Nadpis"),
    ("accent", "Nadpis — zvýrazněný konec"), ("intro", "Úvodní odstavec"), ("lead", "Úvodní odstavec"), ("body", "Text"), ("text", "Text"),
    ("next", "Nadpis „Co bude dál“"), ("more", "Doplňující věta"), ("closing", "Rozloučení před podpisem"), ("cta", "Text tlačítka"),
    ("button", "Text tlačítka"), ("note", "Poznámka"), ("help", "Nápověda"),
];

/// Popisky polí e-mailů pro Studio (18. 12. 2026): klíč šablony → česky, co pole v e-mailu je.
/// Bez popisku by editor ukazoval holý klíč (`leadMixed`). Klíče sdílené víc šablonami mají
/// popisek, který sedí na všechny; text pole sám je vidět vedle.
const POPISKY_POLI: &[(&str, &str)] = &[
    ("about", "Představení (kdo jsem)"), ("accentCancelled", "Nadpis — konec (zrušení)"), ("accentClaim", "Nadpis — konec (reklamace)"),
    ("accentDone", "Nadpis — konec (vyřízeno)"), ("accentDoneClaim", "Nadpis — konec (reklamace vyřízena)"), ("accentEdit", "Nadpis — konec (úprava objednávky)"),
    ("accentReturn", "Nadpis — konec (vrácení)"), ("account", "Popisek „Účet“"), ("address", "Popisek doručovací adresy"),
    ("adr", "Mimosoudní řešení sporů (ČOI)"), ("afterNothingHow", "Co se stane po zrušení (nic nedoplácíte)"), ("afterPayment", "Co bude po zaplacení doplatku"),
    ("afterPhysical", "Co bude po zaplacení (tištěný poukaz)"), ("agreedPrice", "Popisek „Domluvená cena“"), ("amount", "Popisek „Částka“"),
    ("appeal", "Možnost ozvat se (nesouhlas)"), ("arrange", "Domluva termínu vyzvednutí"), ("attached", "Věta o faktuře v příloze"),
    ("autoCancelled", "Objednávka zrušena automaticky (nic nezaplaceno)"), ("balance", "Popisek „Doplatek“"), ("balanceDue", "Popisek „Zbývá doplatit“"),
    ("balanceNext", "Co bude s doplatkem (výrobek hotový)"), ("balanceNote", "Kdy se platí doplatek"), ("balanceText", "Doplatek zakázky v potvrzení objednávky"),
    ("bankNote", "Kdy se peníze připíšou (banka)"), ("bankTiming", "Doba připsání peněz"), ("bannerCta", "Text tlačítka v banneru"),
    ("before", "Popisek „Původně“"), ("browse", "Tlačítko „Prohlédnout nabídku“"), ("buyerNoPdf", "Pokyny kupujícímu (bez PDF)"),
    ("buyerPdf", "Pokyny kupujícímu (poukaz v PDF)"), ("buyerPrint", "Pokyny k tisku kartičky (kupující)"), ("canWait", "Objednávka počká (nehodí se teď)"),
    ("cancelled", "Popisek „Zrušeno“"), ("cardTiming", "Doba připsání peněz na kartu"), ("care", "Rada k péči o keramiku"),
    ("carrier", "Popisek „Dopravce“"), ("carrierDamage", "Popisek „Poškozeno přepravou“"), ("carrierNote", "Poškození přepravou řeším s dopravcem"),
    ("carrierNotice", "Jak dá dopravce vědět o doručení"), ("cartHeading", "Nadpis „Co máte v košíku“"), ("cause", "Popisek „Příčina“"),
    ("channel", "Popisek „Způsob“"), ("check", "Když něco nesedí (odpovězte)"), ("claimOnline", "Reklamace online — úvod k odkazu"),
    ("claimOrReturn", "Nadpis „Reklamace nebo vrácení“"), ("closingSeller", "Rozloučení (omluva a poděkování)"), ("cod", "Popisek „Dobírka při převzetí“"),
    ("codFee", "Popisek „Doběrečné“"), ("codeLabel", "Popisek kódu"), ("commission", "Popisek „Zakázka“"),
    ("commissionPayments", "Nadpis „Platby zakázky“"), ("confirm", "Potvrzení / kdy vzniká smlouva"), ("confirmAccent", "Nadpis — zvýrazněný konec (potvrzení odběru)"),
    ("confirmButton", "Tlačítko „Potvrdit odběr“"), ("confirmIntro", "Úvod (potvrzení odběru)"), ("confirmLater", "Potvrzení pošlu po vyřízení"),
    ("confirmNotYou", "Když jste se nepřihlásili vy"), ("confirmNote", "Co budu posílat (potvrzení odběru)"), ("confirmPreview", "Text v náhledu schránky (potvrzení odběru)"),
    ("confirmPromise", "Slib: bez potvrzení nic neposílám"), ("confirmTitle", "Nadpis potvrzení"), ("consentBefore", "Souhlas se zásadami — úvod k odkazu"),
    ("contact", "Kontaktní věta (napište mi)"), ("content", "Popisek „Obsah oznámení“"), ("contents", "Popisek „Obsah“"),
    ("contract", "Potvrzení zakázky v příloze"), ("controller", "Popisek „Správce údajů“"), ("creditNote", "Popisek „Dobropis“"),
    ("creditNotePdf", "Odkaz na dobropis (PDF)"), ("damagedHeading", "Nadpis „Dorazila zásilka poškozená?“"), ("damagedItem", "Popisek „Poškozený kus“"),
    ("dataUse", "K čemu použiju údaje z poptávky"), ("deadline", "Popisek „Lhůta“"), ("deadlineClaim", "Lhůta vyřízení reklamace"),
    ("deadlineReturn", "Lhůta vrácení peněz"), ("defaultConfirmation", "Výchozí: kdy se platba potvrdí"), ("defaultDeadline", "Výchozí lhůta vrácení peněz"),
    ("defaultLocation", "Výchozí místo vyzvednutí"), ("defaultMethod", "Výchozí způsob platby"), ("defaultReturnMethod", "Výchozí způsob vrácení zboží"),
    ("defaultTime", "Výchozí doba připsání peněz"), ("deletedOn", "Popisek „Smazán dne“"), ("delivery", "Popisek „Doručení“"),
    ("deliveryPayment", "Nadpis „Doručení a platba“"), ("deposit", "Popisek „Záloha“"), ("depositPaid", "Popisek „Zaplaceno zálohou“"),
    ("dimensions", "Popisek „Rozměry“"), ("discountLabel", "Popisek „Sleva“"), ("download", "Tlačítko stažení faktury"),
    ("downloadConfirmation", "Tlačítko stažení potvrzení"), ("downloadPdf", "Tlačítko stažení poukazu"), ("downloadProtocol", "Tlačítko stažení protokolu"),
    ("editOrder", "Tlačítko „Upravit objednávku“"), ("electronic", "Podoba: elektronický poukaz"), ("email", "Popisek „E-mail“"),
    ("estimate", "Popisek „Odhad doručení“"), ("excluded", "Popisek „Vyjmuto (zakázka)“"), ("excludedNote", "Proč je zakázka z odstoupení vyjmutá"),
    ("exclusions", "Na co se sleva nevztahuje"), ("eyebrowClaim", "Malý nadpis (reklamace)"), ("eyebrowEdit", "Malý nadpis (úprava objednávky)"),
    ("eyebrowReturn", "Malý nadpis (vrácení)"), ("fallback", "Když tlačítko nefunguje (adresa)"), ("fallbackBefore", "Když odkaz nefunguje — úvod"),
    ("finish", "Tlačítko „Dokončit objednávku“"), ("finishOrder", "Tlačítko „Dokončit objednávku“"), ("footer", "Patička (stav objednávky v účtu)"),
    ("forLabel", "Popisek „Pro“ (obdarovaný)"), ("fragile", "Věta o křehké keramice a balení"), ("frequency", "Jak často budu psát"),
    ("glaze", "Glazura — odkaz na protokol"), ("glazeAttached", "Glazura — protokol v příloze"), ("goods", "Popisek „Zboží“"),
    ("googleWhy", "Proč recenze na Googlu"), ("guest", "Pokyn pro nakupující bez účtu"), ("h1Cancelled", "Nadpis (zrušení)"),
    ("h1Claim", "Nadpis (reklamace)"), ("h1Edit", "Nadpis (úprava objednávky)"), ("h1Return", "Nadpis (vrácení)"),
    ("handmade", "Věta o ruční výrobě"), ("helpAfter", "Pomoc s platbou — konec věty"), ("helpBefore", "Pomoc s platbou — začátek věty"),
    ("hidden", "Recenze skryta — úvod"), ("hours", "Popisek „Otevírací doba“"), ("howTo", "Jak uplatnit kód"),
    ("imageAlt", "Popis fotky (pro čtečky)"), ("inCart", "Nadpis „V košíku“"), ("inspect", "Prohlédněte zásilku při převzetí"),
    ("introBalance", "Úvod (doplatek dorazil)"), ("introCancelled", "Úvod (objednávka zrušena)"), ("introCheckout", "Úvod (platba v pokladně neprošla)"),
    ("introClaim", "Úvod (reklamace vyřízena)"), ("introCommission", "Úvod (výrobek na zakázku)"), ("introEdit", "Úvod (úprava objednávky — vrácený rozdíl)"),
    ("introGateway", "Úvod (peníze vráceny platební bránou)"), ("introManual", "Úvod (peníze vracím ručně)"), ("introPickup", "Úvod (osobní odběr)"),
    ("introReturn", "Úvod (vrácení vyřízeno)"), ("introShipping", "Úvod (odeslání poštou)"), ("invoice", "Příplatek a faktura"),
    ("invoiceAfter", "Faktura na doplatek — konec věty"), ("invoiceLink", "Text odkazu na fakturu"), ("invoiceNumber", "Popisek „Číslo faktury“"),
    ("itemsHeading", "Nadpis „Co jste si objednali“"), ("keep", "Uschovejte si dokument"), ("kept", "Popisek „Záloha (nevrací se)“"),
    ("kindLabel", "Popisek „Podoba“"), ("leadBalance", "Úvod (faktura za doplatek)"), ("leadDeposit", "Úvod (faktura za zálohu)"),
    ("leadFull", "Úvod (faktura k objednávce)"), ("leadFullNoPdf", "Úvod (faktura bez přílohy)"), ("leadMixed", "Úvod (faktura: zboží i záloha)"),
    ("lines", "Nadpis „Vrácené položky“"), ("locale", "Jazyk dokumentu (technické)"), ("lowest30", "Nejnižší cena za 30 dní"),
    ("manage", "Nadpis „Správa objednávky“"), ("manageText", "Co jde v objednávce změnit"), ("manualRefund", "Peníze vracím ručně"),
    ("method", "Popisek „Způsob platby“"), ("motif", "Popisek „Motiv / text / číslo“"), ("myOrder", "Tlačítko „Moje objednávka“"),
    ("name", "Popisek „Jméno“"), ("newDate", "Popisek „Nový termín“"), ("nextLabel", "Popisek „Co bude dál“"),
    ("noWithdrawal", "Zakázku nelze vrátit (odstoupení)"), ("notShippedPartial", "Zboží neodesláno — část objednávky"), ("notShippedWhole", "Zboží neodesláno — celá objednávka"),
    ("notYou", "Když to nebyli vy"), ("notYouBefore", "Když jste o smazání nežádali — úvod"), ("noteGateway", "Kdy uvidíte peníze (platební brána)"),
    ("noteManual", "Číslo účtu si vyžádám"), ("nothingCharged", "Nic se nestrhlo"), ("nothingNeeded", "Nic dalšího nepotřebuji"),
    ("nothingPaid", "Zrušeno, nic nezaplaceno"), ("nothingToRefund", "Není co vracet"), ("nothingToReturn", "Nic posílat nemusíte"),
    ("number", "Popisek „Číslo zásilky“"), ("objection", "Právo vznést námitku (GDPR)"), ("offer", "Co bude v nabídce"),
    ("offerTitle", "Nadpis „Nabídka“"), ("openDocument", "Tlačítko „Otevřít dokument“"), ("order", "Popisek „Objednávka“"),
    ("orderContents", "Nadpis „Co bylo v objednávce“"), ("orderDate", "Popisek „Datum objednání“"), ("orderNumberNote", "Číslo objednávky pro komunikaci"),
    ("orders", "Doklady uchováváme (zákon)"), ("original", "Popisek „Původní částka“"), ("originalDate", "Popisek „Původní termín“"),
    ("outro", "Závěr (pošlu potvrzení)"), ("packaging", "Popisek „Balné“"), ("packing", "Jak zboží zabalit zpět"),
    ("paid", "Zaplaceno, stačí přijít"), ("paidDeposit", "Popisek „z toho záloha zakázky“"), ("paidFor", "Nadpis „Za co jste zaplatili“"),
    ("paidForBalance", "Nadpis „Za co je doplatek“"), ("paidForHeading", "Nadpis „Za co platba byla“"), ("paidGoods", "Popisek „z toho ostatní zboží…“"),
    ("paidNext", "Co bude dál (zaplaceno, balím)"), ("paidNote", "Zakázka zaplacená celá"), ("paidNow", "Popisek „Zaplaceno teď“"),
    ("payAgree", "Platba převodem — konec věty"), ("payBalance", "Tlačítko „Zaplatit doplatek“"), ("payCashBefore", "Platba při vyzvednutí — začátek věty"),
    ("payOnSite", "Popisek „Zaplatíte na místě“"), ("payment", "Popisek „Platba“"), ("period", "Jak dlouho údaje mám (GDPR)"),
    ("phone", "Popisek „Telefon“"), ("photoAlt", "Popis fotky (pro čtečky)"), ("photoOnly", "Text ke zprávě jen s fotkou"),
    ("photos", "Popisek „Fotografie místa“"), ("physical", "Podoba: tištěný poukaz"), ("pickUpBy", "Popisek „Vyzvednout do“"),
    ("pickupInWorkshop", "Popisek „Osobní odběr v dílně“"), ("pickupPoint", "Popisek „Výdejní místo“"), ("piece", "Malý nadpis (kousek z dílny)"),
    ("place", "Popisek „Místo“"), ("previewCheckout", "Text v náhledu schránky (platba neprošla)"), ("printCard", "Odkaz na kartičku k tisku"),
    ("privacy", "Text odkazu na zásady ochrany údajů"), ("privacyIntro", "Úvod k ochraně osobních údajů (GDPR)"), ("privacyLink", "Odkaz na zásady ochrany údajů"),
    ("privacyTitle", "Nadpis „Vaše osobní údaje“"), ("problem", "Když něco nesedí (napište mi)"), ("product", "Popisek „Výrobek“"),
    ("productPrice", "Popisek „Cena výrobku“"), ("production", "Kdy začnu vyrábět"), ("productionTitle", "Nadpis „Výroba“"),
    ("protocol", "Odkaz na protokol (PDF)"), ("protocolHint", "Kde stáhnout protokol"), ("purpose", "Proč údaje potřebuji (GDPR)"),
    ("questions", "Dotazy — začátek věty"), ("rateOnSite", "Tlačítko „Ohodnotit na webu“"), ("readyFrom", "Popisek „Připraveno od“"),
    ("reason", "Popisek „Důvod“"), ("reasonLabel", "Popisek „Důvod zamítnutí“"), ("received", "Popisek „Přijato“"),
    ("recipientPdf", "Pokyny obdarovanému (poukaz v PDF)"), ("recipientPrint", "Pokyny k tisku kartičky (obdarovaný)"), ("recipients", "Komu údaje předávám (GDPR)"),
    ("refund", "Popisek „Vrátím vám“"), ("refundAmount", "Popisek „Vrácená částka“"), ("refundLines", "Nadpis „Vrácené položky“"),
    ("refundMethod", "Popisek „Vrácení peněz“"), ("refundPartial", "Lhůta vrácení peněz — část objednávky"), ("refundWhole", "Lhůta vrácení peněz — celá objednávka"),
    ("refunded", "Popisek „Vráceno“"), ("refundedVia", "Popisek „Vráceno“ (způsob)"), ("rejected", "Úvod (recenze nezveřejněna)"),
    ("remaining", "Popisek „Zbývá doplatit“"), ("remainingLabel", "Popisek „Zbývá“ (zůstatek poukazu)"), ("reply", "Jak mi odpovědět"),
    ("replyButton", "Tlačítko „Odpovědět“"), ("requested", "Popisek „Požadujete“"), ("resolution", "Popisek „Způsob vyřízení“"),
    ("resolvedAt", "Popisek „Vyřízeno dne“"), ("resubscribe", "Tlačítko „Přihlásit se znovu“"), ("retry", "Tlačítko „Zopakovat platbu“"),
    ("returnNo", "Popisek čísla žádosti"), ("review", "Tlačítko „Napsat recenzi“"), ("reviewGoogle", "Tlačítko „Recenze na Google“"),
    ("rights", "Vaše práva (GDPR)"), ("safety", "Bezpečnost odkazu"), ("sameWay", "Peníze vracím stejnou cestou"),
    ("scope", "Popisek „Rozsah“"), ("scopePartial", "Rozsah: část objednávky"), ("scopeWhole", "Rozsah: celá smlouva"),
    ("shipping", "Popisek „Poštovné“"), ("shop", "Tlačítko „Vybrat keramiku“"), ("signedIn", "Pokyn: buďte přihlášení"),
    ("soon", "Text „co nevidět“ (bez data)"), ("sorry", "Omluva"), ("source", "Jaké údaje mám a odkud (GDPR)"),
    ("started", "Výroba začala"), ("statement", "Prohlášení o odstoupení"), ("step2Wait", "Krok 2: kdy vrátím peníze"),
    ("step3", "Krok 3: snížení hodnoty zboží"), ("stillMakingMany", "Ještě dodělávám (víc kousků)"), ("stillMakingOne", "Ještě dodělávám (jeden kousek)"),
    ("submitted", "Popisek „Přijato“ (datum)"), ("subtotal", "Popisek „Mezisoučet“"), ("summary", "Nadpis „Souhrn“"),
    ("surcharge", "Popisek „Příplatek“"), ("takeover", "Popisek „Převzetí zboží“"), ("terms", "Odkaz na obchodní podmínky (výroba)"),
    ("thanks", "Poděkování"), ("to", "Popisek „Kam jde“"), ("total", "Popisek „Celkem“"),
    ("totalPaid", "Popisek „Celkem zaplaceno“"), ("track", "Tlačítko „Sledovat objednávku“"), ("trackClaim", "Tlačítko „Sledovat stav žádosti“"),
    ("tracking", "Popisek „Číslo zásilky“"), ("unchanged", "Objednávka se nemění (znovu zaslaný dokument)"), ("unsubscribeAfter", "Odhlášení — konec věty"),
    ("unsubscribeBefore", "Odhlášení — začátek věty"), ("unsubscribeFooter", "Odhlášení v patičce"), ("unsubscribeLink", "Text odkazu na odhlášení"),
    ("unsubscribeLinkBefore", "Odhlášení — úvod k odkazu"), ("unsubscribeLinkText", "Text odkazu na odhlášení"), ("unsubscribeWrite", "Odhlášení e-mailem — úvod"),
    ("validLabel", "Popisek „Platí do“"), ("valueLabel", "Popisek „Hodnota“"), ("view", "Tlačítko „Zobrazit výrobek“"),
    ("viewOrder", "Tlačítko „Zobrazit objednávku“"), ("viewPrint", "Tlačítko „Zobrazit a vytisknout“"), ("viewProduct", "Tlačítko „Zobrazit výrobek“"),
    ("voucherPage", "Text odkazu na stránku poukazu"), ("welcomeAccent", "Nadpis — zvýrazněný konec (vítejte)"), ("welcomeFrequency", "Jak často píšu (vítejte)"),
    ("welcomeIntro", "Úvod (vítejte)"), ("welcomeNote", "Co budu posílat (vítejte)"), ("welcomePreview", "Text v náhledu schránky (vítejte)"),
    ("welcomeTitle", "Nadpis (vítejte)"), ("why", "Proč tuto zprávu dostáváte"), ("wish", "Popisek „Co si představujete“"),
    ("withdrawalBefore", "Odstoupení do 14 dnů — úvod"), ("withdrawalLink", "Odkaz „Odstoupit od smlouvy“"), ("withdrawalOnline", "Odstoupení online — úvod"),
    ("withdrawalOnlineAfter", "Odstoupení online — konec věty"), ("withdrawalPlain", "Odstoupení (bez online formuláře)"), ("withdrawnItems", "Popisek „Odstupujete od“"),
    ("write", "Tlačítko „Napsat“"), ("yourCommission", "Popisek „Vaše zakázka“"), ("yourPiece", "Text „váš kousek“"),
    ("yours", "Popisek „Vaše zpráva“"),
    // Kurzy, kampaň se slevou a nový balíček (19. 12. 2026).
    ("courseLabel", "Popisek „Kurz“"), ("whenLabel", "Popisek „Kdy“"), ("placeLabel", "Popisek „Kde“"),
    ("termLabel", "Popisek „Termín“"), ("personsLabel", "Popisek „Počet osob“"), ("durationLabel", "Popisek „Délka“"),
    ("priceLabel", "Popisek „Cena“"), ("paidLabel", "Popisek „Zaplaceno“"), ("unpaidLabel", "Popisek „Cena (nezaplaceno)“"),
    ("totalPriceLabel", "Popisek „Cena celkem“"), ("toPayExtraLabel", "Popisek „K doplacení“"), ("refundingLabel", "Popisek „Vracím“"),
    ("toPayLabel", "Popisek „K zaplacení“"), ("onSitePriceLabel", "Popisek „Cena (na místě)“"), ("benefitLabel", "Popisek „Zvýhodnění“"),
    ("separatelyLabel", "Popisek „Jednotlivě“"), ("bundlePriceLabel", "Popisek „Cena balíčku“"), ("whyCourse", "Proč zprávu dostáváte (rezervace kurzu)"),
    ("replyHere", "Jak se ozvat (odpovědí na e-mail)"), ("replyContact", "Jak se ozvat (e-mail a telefon)"), ("viewReservation", "Tlačítko „Zobrazit rezervaci“"),
    ("viewAndPay", "Tlačítko „Zobrazit rezervaci a zaplatit“"), ("bookAgainNote", "Místo jde rezervovat znovu"), ("bookAgain", "Tlačítko „Rezervovat znovu“"),
    ("paidMeanwhile", "Když platbu mezitím odeslali"), ("clothes", "Co si vzít na sebe"), ("payOnSiteHow", "Jak zaplatit na místě"),
    ("cannotCome", "Když nemůžou přijít"), ("previewApproved", "Text v náhledu schránky (žádost schválena)"), ("previewDenied", "Text v náhledu schránky (žádost zamítnuta)"),
    ("previewReceived", "Text v náhledu schránky (žádost přijata)"), ("eyebrowApproved", "Malý nadpis (žádost schválena)"), ("eyebrowDenied", "Malý nadpis (žádost zamítnuta)"),
    ("eyebrowReceived", "Malý nadpis (žádost přijata)"), ("titleApproved", "Nadpis (žádost schválena)"), ("accentApproved", "Nadpis — konec (žádost schválena)"),
    ("titleDenied", "Nadpis (žádost zamítnuta)"), ("accentDenied", "Nadpis — konec (žádost zamítnuta)"), ("titleReceived", "Nadpis (žádost přijata)"),
    ("accentReceived", "Nadpis — konec (žádost přijata)"), ("introApproved", "Úvod (žádost schválena)"), ("introDenied", "Úvod (žádost zamítnuta)"),
    ("introReceived", "Úvod (žádost přijata)"), ("howToPay", "Jak zaplatit a do kdy držím místo"), ("confirmReservation", "Tlačítko „Potvrdit rezervaci“"),
    ("otherTerm", "Nabídka jiného termínu"), ("pickOtherTerm", "Tlačítko „Vybrat jiný termín“"), ("spotNote", "Když se místo mezitím uvolní"),
    ("introByCustomer", "Úvod (zrušil zákazník)"), ("introByMe", "Úvod (zrušila jsem já)"), ("moneyBack", "Peníze vracím na účet"),
    ("moneyBackManual", "Peníze vrátím ručně"), ("moneyBackOnSite", "Peníze vrátím (platba na místě)"), ("nextTimeByCustomer", "Závěr (zrušil zákazník)"),
    ("nextTimeByMe", "Závěr (zrušila jsem já)"), ("pickNewTerm", "Tlačítko „Vybrat nový termín“"), ("closingByCustomer", "Rozloučení (zrušil zákazník)"),
    ("closingByMe", "Rozloučení (zrušila jsem já)"), ("newTerms", "Kde najdou nové termíny"), ("enoughSpots", "Pro kolik lidí je místo"),
    ("hurry", "Místo má, kdo dřív rezervuje"), ("bookSpot", "Tlačítko „Rezervovat místo“"), ("noInterest", "Když už nemají zájem"),
    ("previewPaid", "Text v náhledu schránky (zaplaceno)"), ("previewFailed", "Text v náhledu schránky (platba neprošla)"), ("previewAwaiting", "Text v náhledu schránky (čeká na platbu)"),
    ("previewOnSite", "Text v náhledu schránky (platba na místě)"), ("eyebrowChange", "Malý nadpis (úprava rezervace)"), ("eyebrowPaid", "Malý nadpis (zaplaceno)"),
    ("eyebrowFailed", "Malý nadpis (platba neprošla)"), ("titleFailed", "Nadpis (platba neprošla)"), ("titleSupplement", "Nadpis (doplatek za víc osob)"),
    ("titleChanged", "Nadpis (rezervace upravená)"), ("accentPaid", "Nadpis — konec (zaplaceno)"), ("accentOnSite", "Nadpis — konec (platba na místě)"),
    ("accentAwaiting", "Nadpis — konec (čeká na platbu)"), ("accentFailed", "Nadpis — konec (platba neprošla)"), ("accentSupplement", "Nadpis — konec (čeká na doplatek)"),
    ("accentRefund", "Nadpis — konec (vracím rozdíl)"), ("introPaid", "Úvod (zaplaceno)"), ("introOnSite", "Úvod (platba na místě)"),
    ("introAwaiting", "Úvod (čeká na platbu)"), ("introFailed", "Úvod (platba neprošla)"), ("introSupplement", "Úvod (doplatek za víc osob)"),
    ("introRefund", "Úvod (vracím rozdíl)"), ("introRefundManual", "Úvod (rozdíl vrátím ručně)"), ("justCome", "Co s sebou (zaplaceno)"),
    ("attachedBoth", "Příloha: pozvánka i faktura"), ("attachedInvitation", "Příloha: jen pozvánka"), ("attachedInvoice", "Příloha: jen faktura"),
    ("invitationHow", "Co s pozvánkou"), ("failedHow", "Jak zaplatit znovu"), ("failedHold", "Jak dlouho držím místo (platba neprošla)"),
    ("awaitingHow", "Co dělat po zaplacení (čeká na platbu)"), ("awaitingHold", "Jak dlouho držím místo (čeká na platbu)"), ("onSiteHow", "Platba na místě a co s sebou"),
    ("ifCannotCome", "Začátek poučení „Kdyby vám termín nevyšel“"), ("payExtra", "Tlačítko „Doplatit“"), ("payAgain", "Tlačítko „Zaplatit znovu“"),
    ("payNow", "Tlačítko „Zaplatit“"), ("invitationPdf", "Tlačítko „Pozvánka (PDF)“"), ("invoicePdf", "Tlačítko „Stáhnout fakturu (PDF)“"),
    ("previewCode", "Text v náhledu schránky (se slevovým kódem)"), ("bundleHeading", "Nadpis „Balíček“"), ("bundleContents", "Nadpis „Co je v balíčku“"),
    ("saving", "Kolik balíčkem ušetří"), ("viewBundle", "Tlačítko „Prohlédnout balíček“"), ("askBundle", "Dotaz na balíček (označení)"),
];

fn lookup<'a>(table: &'a [(&str, &str)], k: &str) -> Option<&'a str> {
    table.iter().find(|(a, _)| *a == k).map(|(_, b)| *b)
}

/// `categoryOf(template)`.
fn category_of(t: &str) -> &'static str {
    if let Some(c) = KATEGORIE.iter().find(|(a, _)| *a == t).map(|(_, b)| *b) {
        return c;
    }
    if t.starts_with("course-") {
        "kurzy"
    } else if PRO_MAJITELKU.contains(&t) {
        "admin-ostatni"
    } else {
        "ostatni"
    }
}

fn categories_json() -> Value {
    Value::Array(CATEGORIES.iter().map(|(k, l, a)| json!({ "key": k, "label": l, "audience": a })).collect())
}

// ── katalog šablon ze služby obchodu ───────────────────────────────────────────────

/// Katalog: (id, předmět, pole v pořadí klíčů JSON).
type Catalog = Vec<Value>;

fn cache() -> &'static Mutex<Option<(Instant, Catalog)>> {
    static C: std::sync::OnceLock<Mutex<Option<(Instant, Catalog)>>> = std::sync::OnceLock::new();
    C.get_or_init(|| Mutex::new(None))
}

/// `fetchEmailTemplateCatalog` — `GET {storefront}/api/internal/email/templates`, minuta v paměti.
async fn load_catalog(state: &AppState) -> Result<Catalog, String> {
    if let Some((at, c)) = cache().lock().ok().and_then(|g| g.clone()) {
        if at.elapsed() < Duration::from_secs(60) {
            return Ok(c);
        }
    }
    let var = |k: &str| std::env::var(k).ok().map(|v| v.trim().to_string()).filter(|v| !v.is_empty());
    let (Some(base), Some(secret)) = (var("STOREFRONT_INTERNAL_URL").or_else(|| var("STOREFRONT_PUBLIC_URL")), var("SERVICE_PAIR_SECRET").or_else(|| var("REVALIDATE_SECRET"))) else {
        return Err("E-mailová služba storefrontu není nastavená — chybí STOREFRONT_INTERNAL_URL/STOREFRONT_PUBLIC_URL nebo SERVICE_PAIR_SECRET/REVALIDATE_SECRET.".into());
    };
    let url = format!("{}/api/internal/email/templates", base.trim_end_matches('/'));
    let res = state.http.get(&url).bearer_auth(&secret).timeout(Duration::from_secs(30)).send().await.map_err(|e| format!("E-mailová služba storefrontu neodpovídá ({url}): TypeError: fetch failed{}", if e.is_timeout() { " (timeout)" } else { "" }))?;
    let status = res.status();
    let text = res.text().await.unwrap_or_default();
    let parsed: Option<Value> = if text.is_empty() { None } else { serde_json::from_str(&text).ok() };
    if !status.is_success() {
        let msg = parsed.as_ref().and_then(|p| p.get("message")).and_then(Value::as_str).filter(|m| !m.is_empty()).map(str::to_string);
        return Err(msg.unwrap_or_else(|| {
            let snippet: String = String::from_utf16_lossy(&text.encode_utf16().take(200).collect::<Vec<u16>>());
            format!("HTTP {}{}", status.as_u16(), if text.is_empty() { String::new() } else { format!(": {snippet}") })
        }));
    }
    let Some(body) = parsed else { return Err(format!("E-mailová služba vrátila neplatnou odpověď ({url}).")) };
    let templates = body.get("templates").and_then(Value::as_array).cloned().unwrap_or_default();
    if let Ok(mut g) = cache().lock() {
        *g = Some((Instant::now(), templates.clone()));
    }
    Ok(templates)
}

fn info_of<'a>(catalog: &'a Catalog, t: &str) -> Option<&'a Value> {
    catalog.iter().find(|i| i.get("id").and_then(Value::as_str) == Some(t))
}

fn unavailable(detail: &str) -> Response {
    (
        StatusCode::SERVICE_UNAVAILABLE,
        Json(json!({ "message": format!("Seznam e-mailů teď nejde načíst — e-mailová služba obchodu (storefront) neodpovídá. {detail}") })),
    )
        .into_response()
}

/// `emailTextCatalog(stored, catalog)`.
fn email_text_catalog(stored: Option<&Value>, catalog: &Catalog) -> Vec<Value> {
    let mut list: Vec<(usize, usize, String, Value)> = Vec::new();
    let cat_rank = |k: &str| CATEGORIES.iter().position(|(c, _, _)| *c == k).unwrap_or(CATEGORIES.len());
    for t in TEMPLATE_IDS {
        let saved = stored.and_then(|s| s.get(*t)).and_then(Value::as_object).cloned().unwrap_or_default();
        let info = info_of(catalog, t);
        let fields: Vec<Value> = info
            .and_then(|i| i.get("fields"))
            .and_then(Value::as_object)
            .map(|f| {
                f.iter()
                    .filter_map(|(k, v)| {
                        let d = v.as_str()?;
                        Some(json!({ "key": k, "label": lookup(POPISKY, k).or_else(|| lookup(POPISKY_POLI, k)).unwrap_or(k), "default": d, "value": saved.get(k).cloned().unwrap_or(json!("")) }))
                    })
                    .collect()
            })
            .unwrap_or_default();
        let subject_default = info.and_then(|i| i.get("subject")).and_then(Value::as_str).unwrap_or("").to_string();
        let for_owner = PRO_MAJITELKU.contains(t);
        let editable_subject = !PREDMET_Z_KODU.contains(t);
        let title = if *t == "merchant-notification" {
            "Ostatní upozornění".to_string()
        } else if subject_default.is_empty() {
            t.to_string()
        } else {
            subject_default.clone()
        };
        let category = category_of(t);
        let v = json!({
            "id": t,
            "template": t,
            "title": title,
            "audience": if for_owner { "owner" } else { "customer" },
            "forOwner": for_owner,
            "category": category,
            "when": lookup(KDY, t),
            "readOnly": !editable_subject && fields.is_empty(),
            "editableSubject": editable_subject,
            "editableBody": !fields.is_empty(),
            "subject": { "default": subject_default, "value": saved.get("subject").cloned().unwrap_or(json!("")) },
            "fields": fields,
        });
        list.push((cat_rank(category), usize::MAX, title, v));
    }
    for (i, (id, title, category, when, subject)) in ADMIN_VARIANTS.iter().enumerate() {
        let v = json!({
            "id": id, "template": "merchant-notification", "title": title, "audience": "owner", "forOwner": true,
            "category": category, "when": when, "readOnly": true, "editableSubject": false, "editableBody": false,
            "subject": { "default": subject, "value": "" }, "fields": [],
        });
        list.push((cat_rank(category), i, title.to_string(), v));
    }
    // Stabilní řazení jako `Array.prototype.sort` (V8 TimSort je stabilní).
    list.sort_by(|a, b| a.0.cmp(&b.0).then(a.1.cmp(&b.1)).then_with(|| crate::jobs::watches::cs_compare(&a.2, &b.2)));
    list.into_iter().map(|x| x.3).collect()
}

async fn settings(state: &AppState) -> Result<Map<String, Value>, ApiError> {
    let meta: Option<Option<Value>> = sqlx::query_scalar("select metadata from store where deleted_at is null order by created_at asc limit 1").fetch_optional(&state.db).await?;
    let Some(meta) = meta else { return Err(ApiError::NotFound("No store found — merchant settings are stored on the store record.".into())) };
    Ok(parse(meta.as_ref().and_then(|m| m.get("merchant_settings"))))
}

async fn read(State(state): State<Arc<AppState>>) -> Response {
    let catalog = match load_catalog(&state).await {
        Ok(c) => c,
        Err(e) => return unavailable(&e),
    };
    match settings(&state).await {
        Ok(s) => Json(json!({ "emaily": email_text_catalog(s.get("email_texts"), &catalog), "kategorie": categories_json() })).into_response(),
        Err(e) => e.into_response(),
    }
}

/// `cleanEmailTexts(template, values, catalog)`.
fn clean(template: &str, values: &Map<String, Value>, catalog: &Catalog) -> Map<String, Value> {
    let mut allowed = vec!["subject".to_string()];
    if let Some(f) = info_of(catalog, template).and_then(|i| i.get("fields")).and_then(Value::as_object) {
        allowed.extend(f.iter().filter(|(_, v)| v.is_string()).map(|(k, _)| k.clone()));
    }
    values
        .iter()
        .filter_map(|(k, v)| {
            let s = v.as_str()?;
            if !allowed.contains(k) {
                return None;
            }
            // `String(value).slice(0, 5000)` — UTF-16 jednotky.
            let cut = String::from_utf16_lossy(&s.encode_utf16().take(5000).collect::<Vec<u16>>());
            (!cut.trim().is_empty()).then(|| (k.clone(), Value::String(cut)))
        })
        .collect()
}

async fn save(State(state): State<Arc<AppState>>, req: Request) -> Response {
    let raw: Raw = raw(req).await;
    let b = raw.json().unwrap_or_default();
    let template = b.get("template").and_then(Value::as_str).unwrap_or("").to_string();
    if !TEMPLATE_IDS.contains(&template.as_str()) {
        return (StatusCode::BAD_REQUEST, Json(json!({ "message": "Takový e-mail neznáme." }))).into_response();
    }
    let catalog = match load_catalog(&state).await {
        Ok(c) => c,
        Err(e) => return unavailable(&e),
    };
    // `typeof values === "object"` — i pole (klíče indexy) a `null` (→ `{}`).
    let values: Map<String, Value> = match b.get("values") {
        Some(Value::Object(m)) => m.clone(),
        Some(Value::Array(a)) => a.iter().enumerate().map(|(i, v)| (i.to_string(), v.clone())).collect(),
        _ => Map::new(),
    };
    let cleaned = clean(&template, &values, &catalog);
    let mut texts = Map::new();
    texts.insert(template, Value::Object(cleaned));
    let mut patch = Map::new();
    patch.insert("email_texts".into(), Value::Object(texts));
    match super::settings::apply_patch(&state, &patch).await {
        Ok(s) => Json(json!({ "emaily": email_text_catalog(s.get("email_texts"), &catalog), "kategorie": categories_json() })).into_response(),
        Err(e) => e.into_response(),
    }
}

/// `renderEmailPreview` pro běžnou šablonu: `{template, preview: true, texts, legal_facts}`.
async fn preview(State(state): State<Arc<AppState>>, req: Request) -> Response {
    let raw: Raw = raw(req).await;
    let b = raw.json().unwrap_or_default();
    let template = b.get("template").and_then(Value::as_str).unwrap_or("").to_string();
    // Podoby majitelky (díl 7): šablona `merchant-notification` se vzorovou objednávkou
    // (`ADMIN_VARIANTS[].props` z `lib/email-texts.ts`, `email_variants.json`).
    let variant: Option<Value> = if template == "merchant-notification" {
        Some(json!({ "title": "Ostatní upozornění", "props": { "title": "Doplatek přijat", "description": "3 375 Kč · zakázka #1046 · Jana Nováková
Zakázka je zaplacená a připravená k odeslání." } }))
    } else {
        serde_json::from_str::<Vec<Value>>(include_str!("email_variants.json")).ok().and_then(|l| l.into_iter().find(|v| v.get("id").and_then(Value::as_str) == Some(template.as_str())))
    };
    if !TEMPLATE_IDS.contains(&template.as_str()) && variant.is_none() {
        return (StatusCode::BAD_REQUEST, Json(json!({ "message": "Takový e-mail neznáme." }))).into_response();
    }
    let fail = |detail: &str| (StatusCode::SERVICE_UNAVAILABLE, Json(json!({ "message": format!("Náhled teď nejde vykreslit — e-mailová služba obchodu (storefront) neodpovídá. {detail}") }))).into_response();
    let catalog = match load_catalog(&state).await {
        Ok(c) => c,
        Err(e) => return fail(&e),
    };
    let values: Map<String, Value> = match b.get("values") {
        Some(Value::Object(m)) => m.clone(),
        Some(Value::Array(a)) => a.iter().enumerate().map(|(i, v)| (i.to_string(), v.clone())).collect(),
        _ => Map::new(),
    };
    let cleaned = if variant.is_some() { Map::new() } else { clean(&template, &values, &catalog) };
    let legal = match settings(&state).await {
        Ok(s) => crate::provoz::legal_facts::resolve(s.get("legal_facts")),
        Err(_) => Value::Null,
    };
    let body = match &variant {
        Some(v) => json!({ "template": "merchant-notification", "data": v.get("props").cloned().unwrap_or(json!({})), "legal_facts": legal }),
        None => json!({ "template": template, "preview": true, "mark_copy": true, "texts": cleaned, "legal_facts": legal }),
    };
    let var = |k: &str| std::env::var(k).ok().map(|v| v.trim().to_string()).filter(|v| !v.is_empty());
    let (Some(base), Some(secret)) = (var("STOREFRONT_INTERNAL_URL").or_else(|| var("STOREFRONT_PUBLIC_URL")), var("SERVICE_PAIR_SECRET").or_else(|| var("REVALIDATE_SECRET"))) else {
        return fail("E-mailová služba storefrontu není nastavená — chybí STOREFRONT_INTERNAL_URL/STOREFRONT_PUBLIC_URL nebo SERVICE_PAIR_SECRET/REVALIDATE_SECRET.");
    };
    let url = format!("{}/api/internal/email/render", base.trim_end_matches('/'));
    let res = match state.http.post(&url).bearer_auth(&secret).json(&body).timeout(Duration::from_secs(30)).send().await {
        Ok(r) => r,
        Err(_) => return fail(&format!("E-mailová služba storefrontu neodpovídá ({url}): TypeError: fetch failed")),
    };
    let status = res.status();
    let text = res.text().await.unwrap_or_default();
    let parsed: Option<Value> = if text.is_empty() { None } else { serde_json::from_str(&text).ok() };
    if !status.is_success() {
        let msg = parsed.as_ref().and_then(|p| p.get("message")).and_then(Value::as_str).filter(|m| !m.is_empty()).map(str::to_string);
        let snippet = String::from_utf16_lossy(&text.encode_utf16().take(200).collect::<Vec<u16>>());
        return fail(&msg.unwrap_or_else(|| format!("HTTP {}{}", status.as_u16(), if text.is_empty() { String::new() } else { format!(": {snippet}") })));
    }
    let Some(r) = parsed else { return fail(&format!("E-mailová služba vrátila neplatnou odpověď ({url}).")) };
    if let Some(v) = &variant {
        let subject = v.pointer("/props/title").filter(|t| !t.is_null()).or(v.get("title")).cloned().unwrap_or(Value::Null);
        return Json(json!({ "html": r.get("html").cloned().unwrap_or(Value::Null), "subject": subject })).into_response();
    }
    let own = cleaned.get("subject").and_then(Value::as_str).map(str::trim).filter(|s| !s.is_empty()).map(str::to_string);
    let fallback = info_of(&catalog, &template).and_then(|i| i.get("subject")).and_then(Value::as_str).filter(|s| !s.is_empty()).map(str::to_string);
    let subject = own.or(fallback).map(Value::String).unwrap_or_else(|| r.get("subject").cloned().unwrap_or(Value::Null));
    Json(json!({ "html": r.get("html").cloned().unwrap_or(Value::Null), "subject": subject })).into_response()
}
