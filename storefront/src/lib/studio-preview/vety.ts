/**
 * Kde na webu stojí která věta z Texty obchodu — pro náhled ve Studiu.
 *
 * Studio otevře `adresa` a do hashe dá `#veta=<klíč>`. O zbytek se stará
 * `modules/studio-preview/ukazka-vety`: větu na stránce najde; když se zrovna
 * neukazuje (platí jen po nepovedené platbě, v prázdném košíku, v hlášce…),
 * klepne na `klik`, a když ani to nestačí, vloží ji na místo `kde`, kde ji
 * zákazník vidí.
 *
 * Odsud je i seznam pro backend (`backend/src/admin/write/texty_nahledy.json`):
 * po změně spustit `node scripts/texty-nahledy.mjs`.
 *
 * Bez importů schválně: čte to i Node skript.
 */

/** Selektory zkoušené popořadě uvnitř obsahu stránky. `za` / `pred` prvku, `do` = na jeho konec, `hlaska` = vyskakovací zpráva. */
export type MistoVety = { kde?: string[]; jak?: "za" | "pred" | "do" | "hlaska"; klik?: string }
export type StrankaVet = { adresa: string; nazev: string; vety: Record<string, MistoVety> }

const za = (...kde: string[]): MistoVety => ({ kde })
const pred = (...kde: string[]): MistoVety => ({ kde, jak: "pred" })
const doKonce = (...kde: string[]): MistoVety => ({ kde, jak: "do" })
const hlaska: MistoVety = { jak: "hlaska" }
const tady: MistoVety = {}
const poKliku = (klik: string, misto: MistoVety): MistoVety => ({ ...misto, klik })
const vsem = (klice: string[], misto: MistoVety): Record<string, MistoVety> =>
  Object.fromEntries(klice.map((klic) => [klic, misto]))

const KROK = '[class*="ledger"] h2'
const SLEVA = '[data-testid="add-discount-button"]'
const KOUPIT = ['[data-testid="add-product-button"]', '[data-testid="add-bundle-button"]']
const POPIS = '[class*="style_description"]'
const UPRAVA = '[class*="sectionLead"]'
const pokladna = (krok: string) => `/cz/checkout?step=${krok}&ukazka=1`

export const STRANKY_VET: StrankaVet[] = [
  /* Výrobek */
  {
    adresa: "/cz/products/ukazka",
    nazev: "Výrobek",
    vety: {
      "produkt.cekani": za(...KOUPIT),
      "products.price_4": za('[data-testid="product-price"]'),
      "products.price_5": za('[data-testid="product-packaging-price"]', '[data-testid="product-price"]'),
      "products.bundle_actions_2": za(...KOUPIT),
      "products.details_3": za('[data-testid="product-price"]'),
      "bezpecnost.nadpis": doKonce('[data-testid="safety-notice"]'),
      ...vsem(
        ["bezpecnost.kotveni", "bezpecnost.mraz", "bezpecnost.strepy", "bezpecnost.elektro", "bezpecnost.zpetny_odber"],
        doKonce('[data-testid="safety-notice"]')
      ),
      "produkt.recenze_pravidla": za("#product-reviews aside h2"),
      "products.product_reviews_4": za("#product-reviews aside h2"),
      "products.product_reviews_1": hlaska,
      "products.product_reviews_3": hlaska,
    },
  },
  {
    adresa: "/cz/products/ukazka-po-domluve",
    nazev: "Výrobek s cenou po domluvě",
    vety: {
      "produkt.cena_po_domluve": za('[data-testid="product-price"]'),
      "zakazka.panel_zaloha_po_domluve": za('[data-testid="made-to-order-no-return"]', ...KOUPIT),
      "zakazka.stitek_zaloha_po_domluve": za('[data-testid="made-to-order-badge"]'),
    },
  },
  {
    adresa: "/cz/products/ukazka-zakazka",
    nazev: "Výrobek na zakázku",
    vety: {
      ...vsem(
        ["zakazka.panel_nadpis", "zakazka.panel_lhuta", "zakazka.panel_lhuta_rozmezi", "zakazka.panel_zaloha", "zakazka.panel_kosik", "zakazka.panel_bez_vraceni"],
        pred('[data-testid="made-to-order-no-return"]')
      ),
      ...vsem(["zakazka.stitek", "zakazka.stitek_zaloha", "zakazka.stitek_vyroba"], za('[data-testid="made-to-order-badge"]')),
      ...vsem(
        [
          "zakazka.kroky_nadpis",
          "zakazka.krok_zahajeni_nazev",
          "zakazka.krok_zahajeni",
          "zakazka.krok_dokonceni_nazev",
          "zakazka.krok_dokonceni",
          "zakazka.krok_dokonceni_bez_lhuty",
          "zakazka.krok_schvaleni_nazev",
          "zakazka.krok_schvaleni",
          "zakazka.krok_odeslani_nazev",
          "zakazka.krok_odeslani",
          "zakazka.kroky_zruseni",
          "products.made_to_order_notice_1",
        ],
        doKonce('[data-testid="made-to-order-steps"]')
      ),
    },
  },

  /* Košík */
  {
    adresa: "/cz/cart?ukazka=1",
    nazev: "Košík",
    vety: {
      "kosik.doruceni_cz": za('[data-testid="cart-delivery-note"]', "h1"),
      "kosik.platby_cz": za('[data-testid="cart-delivery-note"]', "h1"),
      "kosik.doruceni_sk": za('[data-testid="cart-delivery-note"]', "h1"),
      "kosik.platby_sk": za('[data-testid="cart-delivery-note"]', "h1"),
      "cart.item_1": za('[data-testid="product-title"]'),
      "kosik.dobirka_poplatek": doKonce('[data-testid="items-table"]'),
      "kosik.cena_po_domluve": za('[data-testid="cart-total"]'),
      "kosik.poukaz_nastavit": za('[data-testid="checkout-button"]'),
      "checkout.discount_code_1": tady,
      "slevy.jeden_kod": poKliku(SLEVA, za(SLEVA)),
      "slevy.poukaz": poKliku(SLEVA, za(SLEVA)),
      "slevy.zlevnene": poKliku(SLEVA, za('[data-testid="discount-voucher-note"]', SLEVA)),
    },
  },
  {
    adresa: "/cz/cart/ukazka/canceled",
    nazev: "Po platbě: nezaplaceno",
    vety: { "kosik.platba_zrusena": za(POPIS, "h1") },
  },
  {
    adresa: "/cz/cart/ukazka/pending",
    nazev: "Po platbě: čeká se na banku",
    vety: { "kosik.platba_ceka_brana": za(POPIS, "h1") },
  },

  /* Pokladna */
  {
    adresa: pokladna("address"),
    nazev: "Pokladna: Adresa",
    vety: {
      "checkout.address_select_1": za(KROK),
      "checkout.addresses_2": za(KROK),
      "checkout.addresses_1": pred('[data-testid="submit-address-button"]'),
      "checkout.shipping_address_1": pred('[data-testid="submit-address-button"]'),
      "pokladna.firma_nazev": pred('[data-testid="submit-address-button"]'),
      "pokladna.firma_dic": pred('[data-testid="submit-address-button"]'),
      "checkout.order_summary_disclosure_1": pred("#souhrn-objednavky"),
    },
  },
  {
    adresa: pokladna("delivery"),
    nazev: "Pokladna: Doručení",
    vety: {
      ...vsem(
        ["pokladna.doprava_krehke", "pokladna.doprava_zakazka", "pokladna.doprava_cena_po_domluve"],
        za('[class*="commissionNotice"]', KROK)
      ),
      "pokladna.doprava_poukaz": za(KROK),
      "pokladna.doprava_balikovna_vyber": za('[data-testid="delivery-options-container"]'),
      "pokladna.odber_info": za('[data-testid="delivery-options-container"]'),
    },
  },
  {
    adresa: pokladna("brief"),
    nazev: "Pokladna: Zadání zakázky",
    vety: {
      "zakazka.brief_uvod": za(KROK),
      "zakazka.brief_kosik": doKonce('[data-testid="commission-brief"] header'),
      "zakazka.brief_vyzva": doKonce('[data-testid="commission-brief"]'),
      "checkout.commission_brief_1": doKonce('[data-testid="commission-brief"]'),
    },
  },
  {
    adresa: pokladna("payment"),
    nazev: "Pokladna: Platba",
    vety: {
      ...vsem(
        ["pokladna.platba_uvod", "pokladna.platba_zaloha_kartou", "pokladna.platba_balikovna_karta"],
        doKonce('[class*="methodIntro"]')
      ),
      ...vsem(["pokladna.platba_na_miste", "checkout.payment_1"], za('[class*="methodIntro"]')),
      ...vsem(["pokladna.cena_po_domluve_nula", "kosik.poukaz_vse"], za(KROK)),
      "checkout.production_payment_mode_1": doKonce('[data-testid="production-payment-mode"]'),
      "zakazka.doplatek_recap": doKonce('[data-testid="production-payment-recap"]'),
    },
  },

  /* Hotová objednávka */
  {
    adresa: "/cz/order/ukazka/confirmed",
    nazev: "Hotová objednávka",
    vety: { "objednavka.potvrzeni": za("h1"), "objednavka.podrobnosti_email": za("h1") },
  },
  {
    adresa: "/cz/order/ukazka-zakazka/confirmed",
    nazev: "Hotová objednávka: zakázka",
    vety: {
      ...vsem(
        ["order.commission_conversation_1", "order.commission_conversation_2", "zakazka.brief_poznamka"],
        doKonce('[class*="complete_commission"]')
      ),
      "zakazka.seznam_uvod": pred('[data-testid="commission-panel"]'),
    },
  },
  {
    adresa: "/cz/order/ukazka-doplatek/confirmed",
    nazev: "Hotová objednávka: doplatek",
    vety: vsem(
      ["objednavka.doplatek_prisel", "objednavka.doplatek_zrusen", "objednavka.doplatek_zpracovava", "objednavka.doplatek_odkaz_neplati"],
      za('[class*="complete_hero"]')
    ),
  },

  /* Samoobsluha objednávky */
  {
    adresa: "/cz/order/ukazka/claims",
    nazev: "Reklamace a vrácení: stav",
    vety: vsem(
      ["objednavka.prevzeti_obal", "objednavka.prevzeti_stav", "order.carrier_damage_2", "order.claim_status_8"],
      za(POPIS, "h1")
    ),
  },
  {
    adresa: "/cz/order/ukazka/refund",
    nazev: "Reklamace a vrácení: žádost",
    vety: { "objednavka.poskozeny_obal": za('[class*="style_kinds"]') },
  },
  {
    adresa: "/cz/order/ukazka/odstoupeni",
    nazev: "Odstoupení od smlouvy",
    vety: vsem(["order.withdrawal_1", "order.withdrawal_2"], za('[class*="stepLabel"]')),
  },
  {
    adresa: "/cz/order/ukazka/edit",
    nazev: "Úprava objednávky",
    vety: {
      ...vsem(
        ["order.order_edit_1", "order.order_edit_2", "order.order_edit_3", "order.order_edit_4", "order.order_edit_5", "order.order_edit_6"],
        za('[class*="statusText"]', POPIS)
      ),
      ...vsem(
        [7, 8, 9, 10, 11, 12, 13, 14, 15, 22, 23, 24, 25, 26, 27, 28, 29].map((cislo) => `order.order_edit_${cislo}`),
        za(UPRAVA, POPIS)
      ),
    },
  },
  {
    adresa: "/cz/order/ukazka/transfer/ukazka",
    nazev: "Převod objednávky",
    vety: vsem(["order.transfer_actions_1", "order.transfer_actions_2", "order.transfer_actions_3"], za('[class*="transfer_decision"] h2', "h1")),
  },

  /* Kurzy */
  {
    adresa: "/cz/kurzy",
    nazev: "Kurzy: okno rezervace",
    vety: vsem(
      [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13].map((cislo) => `kurzy.rezervacemodal_${cislo}`),
      za(".kurzyRezervace__head", "#kurzy-about-title")
    ),
  },
  {
    adresa: "/cz/account/ukazka/kurzy",
    nazev: "Účet: kurzy",
    vety: vsem(["kurzy.accountkurzy_1", "kurzy.accountkurzy_2"], za('[class*="description"]', "h1")),
  },

  /* Dárkové poukazy */
  {
    adresa: "/cz/poukaz/ukazka",
    nazev: "Dárkový poukaz",
    vety: {
      ...vsem(
        [4, 5, 7, 8, 9, 10, 12, 14, 15, 16, 17].map((cislo) => `poukaz.poukazdetail_${cislo}`),
        pred("article")
      ),
      ...vsem([1, 2, 3].map((cislo) => `poukaz.poukazdetail_${cislo}`), doKonce('[class*="howTo"]')),
      "poukaz.poukazkarta_1": doKonce("article"),
    },
  },

  /* Účet zákazníka */
  {
    adresa: "/cz/account/ukazka/order",
    nazev: "Účet: detail objednávky",
    vety: vsem(
      ["order.templates_6", "order.templates_7", "order.templates_8", "order.templates_9", "order.templates_10"],
      doKonce('[data-testid="order-details-page-wrapper"]')
    ),
  },
  {
    adresa: "/cz/account/ukazka/orders",
    nazev: "Účet: objednávky",
    vety: { "account.transfer_request_form_1": doKonce('[data-testid="orders-page-wrapper"]') },
  },
  {
    adresa: "/cz/account/ukazka/wishlist",
    nazev: "Účet: oblíbené",
    vety: vsem(["account.templates_24", "account.templates_26", "account.share_button_1"], doKonce('[data-testid="wishlist-page-wrapper"]')),
  },
  {
    adresa: "/cz/account/ukazka/reviews",
    nazev: "Účet: recenze",
    vety: vsem(["account.templates_11", "account.templates_13"], doKonce('[data-testid="reviews-page-wrapper"]')),
  },
  {
    adresa: "/cz/account/ukazka/addresses",
    nazev: "Účet: adresy",
    vety: {
      "account.address_card_1": poKliku('[data-testid="address-delete-button"]', za('[data-testid="address-list"]')),
    },
  },
  {
    adresa: "/cz/account/ukazka/profile",
    nazev: "Účet: profil a heslo",
    vety: { "account.profile_password_1": hlaska },
  },
  {
    adresa: "/cz/account/ukazka",
    nazev: "Účet: smazání účtu",
    vety: vsem(
      ["account.delete_account_1", "account.delete_account_2"],
      poKliku('[data-testid="delete-account-button"]', za('[data-testid="delete-account-button"]'))
    ),
  },
  {
    adresa: "/cz/forgot-password",
    nazev: "Zapomenuté heslo",
    vety: { "account.templates_4": za(POPIS), "account.templates_2": hlaska, "account.templates_3": hlaska },
  },
  {
    adresa: "/cz/reset-password",
    nazev: "Nastavení nového hesla",
    vety: {
      "account.templates_9": za(POPIS),
      "account.templates_10": za(POPIS),
      "account.templates_7": hlaska,
      "account.templates_8": hlaska,
    },
  },
  {
    adresa: "/cz/verify-email",
    nazev: "Potvrzení e-mailu",
    vety: {
      "account.templates_18": hlaska,
      ...vsem([14, 15, 16, 17, 19, 20, 21, 22, 23].map((cislo) => `account.templates_${cislo}`), za(POPIS)),
    },
  },

  /* Ostatní */
  {
    adresa: "/cz/smluvni-podminky",
    nazev: "Obchodní podmínky",
    vety: vsem(["legal.downloads_1", "legal.legaldocument_1"], za('[class*="Downloads"] h2', "h1")),
  },
  {
    adresa: "/cz/certifikaty",
    nazev: "Certifikáty",
    vety: vsem([1, 2, 3, 4, 5, 6, 7].map((cislo) => `certifikaty.certifikaty_${cislo}`), za("h1")),
  },
]

/**
 * Věty, které Texty obchodu ve Studiu nenabízejí.
 *
 * 1. Patří blokům na straně Web (`kosik.*`, `pokladna.kroky`, `global.produkt`):
 *    blok má přednost, takže přepsání tady by se na webu neprojevilo.
 * 2. Zákazník je neuvidí nikdy — vypnutá část webu, vývojová ukázka, zápis do konzole.
 */
export const VETY_MIMO_STUDIO: string[] = [
  "kosik.baleni",
  "kosik.prazdny",
  "kosik.prihlaseni",
  "kosik.platba_zrusena_vyzva",
  "kosik.platba_ceka_prevod",
  "kosik.platba_ceka_obnova",
  "kosik.platba_potvrzuje",
  "pokladna.firma_uvod",
  "products.sold_1",
  "products.sold_2",
  "products.sold_3",

  "store.shophero_1",
  "products.chapter_1",
  "products.chapter_2",
  "products.chapter_3",
  "products.chapter_4",
  "products.details_2",
  "products.price_1",
  "products.price_3",
  "products.buy_now_1",
  "products.bundle_actions_1",
  "products.product_reviews_2",
  "pokladna.adresa_vyber",
  "pokladna.doprava_zmena",
  "pokladna.doprava_vydejni_vyber",
  "checkout.shipping_1",
  "checkout.shipping_2",
  "checkout.payment_2",
  "account.templates_12",
  "account.templates_25",
]

export const mistoVety = (klic: string): { stranka: StrankaVet; misto: MistoVety } | null => {
  const stranka = STRANKY_VET.find((kandidat) => Object.hasOwn(kandidat.vety, klic))
  return stranka ? { stranka, misto: stranka.vety[klic] } : null
}
