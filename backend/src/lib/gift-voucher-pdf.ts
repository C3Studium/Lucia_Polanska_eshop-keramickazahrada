import fontkit from "@pdf-lib/fontkit"
import type { MedusaContainer } from "@medusajs/framework/types"
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils"
import {
  clip,
  concatTransformationMatrix,
  endPath,
  LineCapStyle,
  LineJoinStyle,
  PDFDocument,
  popGraphicsState,
  pushGraphicsState,
  rectangle,
  rgb,
  setCharacterSqueeze,
  setLineJoin,
  setLineWidth,
  setStrokingRgbColor,
  setTextRenderingMode,
  TextRenderingMode,
  type PDFFont,
  type PDFImage,
  type PDFPage,
  type RGB,
} from "pdf-lib"
import QRCode from "qrcode"
import {
  FACE_JPG_BASE64,
  HEADLINE_CS,
  JOST_BOLD_BASE64,
  LOGO_DESIGN,
  REDHAT_REGULAR_BASE64,
  REDHAT_SEMIBOLD_BASE64,
  type TracedShape,
} from "./assets/poukaz-assets"
import { PRIVATE_DOC, resolveFixedKeyProvider, sha256Hex } from "./potvrzeni-zakazky/store"
import type { EmailAttachmentRef } from "./legal/order-legal"
import { getLegalFacts } from "./merchant-settings"
import { formatVoucherCode } from "../modules/gift-voucher/code"
import { formatVoucherCzk, formatVoucherDate } from "./gift-voucher-view"
import { giftVoucherLink } from "./gift-voucher-link"
import { emailLocaleForOrder } from "./customer-email"
import { pick, type EmailLocale, type Localized } from "./email-locale"

/**
 * Dárkový poukaz jako PDF — elektronická podoba té vytištěné kartičky.
 *
 * Předloha je návrh NIKOL-design (DL 210 × 99 mm, perleťový karton,
 * varianta a): béžový podklad, vpravo nahoře keramická tvář, rezavý nadpis
 * „DÁRKOVÝ POUKAZ / NA NÁKUP KERAMIKY“ s bílým obrysem, „V HODNOTĚ“ a bílé
 * pole, věta o uplatnění, kontakt, logo „Lu“, QR kód na web a vpravo dole
 * „kód poukazu“ s bílým polem. Vytištěná kartička má pole prázdná k dopsání
 * rukou; elektronická do nich tiskne hodnotu a kód a vlevo dole platnost.
 *
 * Jedna strana A4 na výšku: nahoře karta v poměru originálu (DL), kterou jde
 * vystřihnout a darovat, pod ní to, co patří spíš kupujícímu — komu, od koho,
 * věnování a jak se poukaz uplatní.
 *
 * Ukládá se jako pozvánka na kurz (`course-invitation.ts`): do R2 pod
 * `gift-vouchers/<poukaz>/poukaz-<otisk>.pdf`. Otisk v názvu znamená, že po
 * změně údajů (prodloužená platnost, opravené věnování) vznikne nový soubor
 * a ten starý zůstane platný u staršího e-mailu.
 */

export type GiftVoucherPdfInput = {
  /** Id poukazu — jen do názvu souboru a do patičky. */
  voucherId: string
  /** Kód k uplatnění, už naformátovaný („KZ-7HQ4-M2XP“). */
  code: string
  /** Hodnota při vystavení („1 500 Kč“). */
  value: string
  /** Zbývá k uplatnění, když je to míň než hodnota, jinak null. */
  balance?: string | null
  /** Platnost („30. 10. 2027“). */
  validUntil: string
  /**
   * Kdy poukaz vznikl (ISO). Razí se do PDF jako datum vytvoření — MUSÍ být
   * odvozené z poukazu, ne z hodin: `doc.save()` jinak zapíše „teď“ a tentýž
   * poukaz vystavený dvakrát má jiné bajty. A protože klíč v úložišti nese
   * otisk obsahu, přibyla by při každém vystavení další kopie téhož souboru.
   */
  issuedAt?: string | null
  recipientName?: string | null
  buyerName?: string | null
  dedication?: string | null
  /** Stránka poukazu na webu, nebo prázdné — pak se neuvádí. */
  voucherUrl?: string | null
  sellerName: string
  sellerAddress: string
  sellerPhone: string
  sellerEmail: string
  sellerWeb: string
  /** Co se zůstatkem při nákupu pod hodnotu (z Právních údajů), nebo prázdné. */
  remainderNote?: string | null
  /**
   * Jazyk poukazu (lib/email-locale) — jazyk objednávky, ze které poukaz
   * vznikl. Bez něj česky (poukaz z administrace, starší volání).
   */
  locale?: EmailLocale | null
}

/**
 * Texty PDF po jazycích. Čeština je původní znění kartičky z dílny; ostatní
 * jazyky dostane zákazník, který poukaz koupil na /sk, /pl nebo /de.
 */
const PDF_COPY: Localized<{
  title1: string
  title2: string
  worth: string
  /** Věta z návrhu karty pod hodnotou. */
  redeemLine: string
  codeLabel: string
  tel: string
  validUntilShort: (date: string) => string
  howToBack: (code: string) => string
  howToSummary: (code: string) => string
  balanceBack: (balance: string, value: string) => string
  balanceSummary: (balance: string, value: string) => string
  remainder: (note: string) => string
  validUntil: (date: string) => string
  howToLabel: string
  forLabel: string
  fromLabel: string
  dedicationLabel: string
  docTitle: (code: string) => string
  docTitlePrint: (code: string) => string
  pdfLang: string
}> = {
  cs: {
    title1: "Dárkový poukaz",
    title2: "na nákup keramiky",
    worth: "v hodnotě",
    redeemLine: "Poukaz můžete uplatnit na e-shopu i přímo v dílně. Poukaz se vztahuje i na zakázkovou výrobu.",
    codeLabel: "kód poukazu",
    tel: "tel.",
    validUntilShort: (date) => `platí do ${date}`,
    howToBack: (code) =>
      `Kód ${code} zadejte v košíku do pole pro slevový kód; jeho hodnota se odečte od ceny nákupu. ` +
      "Uplatnit ho jde i přímo v dílně.",
    howToSummary: (code) =>
      `Kód ${code} zadejte v košíku do pole pro slevový kód; jeho hodnota se odečte od ceny nákupu. ` +
      "Uplatnit ho jde i v dílně — stačí ho ukázat v telefonu nebo vytištěný.",
    balanceBack: (balance, value) => `Zbývá ${balance} z ${value}.`,
    balanceSummary: (balance, value) => `Na poukazu zbývá ${balance} z ${value}.`,
    remainder: (note) => `Když nákup nedosáhne hodnoty poukazu, ${note}.`,
    validUntil: (date) => `Poukaz platí do ${date}.`,
    howToLabel: "Jak poukaz uplatnit",
    forLabel: "Pro",
    fromLabel: "Od",
    dedicationLabel: "Věnování",
    docTitle: (code) => `Dárkový poukaz ${code}`,
    docTitlePrint: (code) => `Dárkový poukaz ${code} — k tisku`,
    pdfLang: "cs-CZ",
  },
  sk: {
    title1: "Darčekový poukaz",
    title2: "na nákup keramiky",
    worth: "v hodnote",
    redeemLine: "Poukaz môžete uplatniť v e-shope aj priamo v dielni. Poukaz sa vzťahuje aj na zákazkovú výrobu.",
    codeLabel: "kód poukazu",
    tel: "tel.",
    validUntilShort: (date) => `platí do ${date}`,
    howToBack: (code) =>
      `Kód ${code} zadajte v košíku do poľa pre zľavový kód; jeho hodnota sa odpočíta od ceny nákupu. ` +
      "Uplatniť ho môžete aj priamo v dielni.",
    howToSummary: (code) =>
      `Kód ${code} zadajte v košíku do poľa pre zľavový kód; jeho hodnota sa odpočíta od ceny nákupu. ` +
      "Uplatniť ho môžete aj v dielni — stačí ho ukázať v telefóne alebo vytlačený.",
    balanceBack: (balance, value) => `Zostáva ${balance} z ${value}.`,
    balanceSummary: (balance, value) => `Na poukaze zostáva ${balance} z ${value}.`,
    remainder: () => "",
    validUntil: (date) => `Poukaz platí do ${date}.`,
    howToLabel: "Ako uplatniť poukaz",
    forLabel: "Pre",
    fromLabel: "Od",
    dedicationLabel: "Venovanie",
    docTitle: (code) => `Darčekový poukaz ${code}`,
    docTitlePrint: (code) => `Darčekový poukaz ${code} — na tlač`,
    pdfLang: "sk-SK",
  },
  pl: {
    title1: "Bon podarunkowy",
    title2: "na zakup ceramiki",
    worth: "o wartości",
    redeemLine: "Bon można wykorzystać w sklepie internetowym i bezpośrednio w pracowni. Obejmuje też wyroby na zamówienie.",
    codeLabel: "kod bonu",
    tel: "tel.",
    validUntilShort: (date) => `ważny do ${date}`,
    howToBack: (code) =>
      `Kod ${code} należy wpisać w koszyku w polu na kod rabatowy; jego wartość zostanie odjęta od ceny zakupu. ` +
      "Można go też wykorzystać bezpośrednio w pracowni.",
    howToSummary: (code) =>
      `Kod ${code} należy wpisać w koszyku w polu na kod rabatowy; jego wartość zostanie odjęta od ceny zakupu. ` +
      "Można go też wykorzystać w pracowni — wystarczy pokazać go w telefonie lub w wersji wydrukowanej.",
    balanceBack: (balance, value) => `Pozostało ${balance} z ${value}.`,
    balanceSummary: (balance, value) => `Na bonie pozostało ${balance} z ${value}.`,
    remainder: () => "",
    validUntil: (date) => `Bon jest ważny do ${date}.`,
    howToLabel: "Jak zrealizować bon",
    forLabel: "Dla",
    fromLabel: "Od",
    dedicationLabel: "Dedykacja",
    docTitle: (code) => `Bon podarunkowy ${code}`,
    docTitlePrint: (code) => `Bon podarunkowy ${code} — do druku`,
    pdfLang: "pl-PL",
  },
  de: {
    title1: "Geschenkgutschein",
    title2: "für Keramik",
    worth: "im Wert von",
    redeemLine: "Einlösbar im Onlineshop und direkt in der Werkstatt. Gilt auch für Auftragsarbeiten.",
    codeLabel: "Gutscheincode",
    tel: "Tel.",
    validUntilShort: (date) => `gültig bis ${date}`,
    howToBack: (code) =>
      `Geben Sie den Code ${code} im Warenkorb in das Feld für den Rabattcode ein; sein Wert wird vom Kaufpreis abgezogen. ` +
      "Einlösen können Sie ihn auch direkt in der Werkstatt.",
    howToSummary: (code) =>
      `Geben Sie den Code ${code} im Warenkorb in das Feld für den Rabattcode ein; sein Wert wird vom Kaufpreis abgezogen. ` +
      "Einlösen können Sie ihn auch in der Werkstatt – zeigen Sie ihn einfach auf dem Handy oder ausgedruckt vor.",
    balanceBack: (balance, value) => `Restguthaben ${balance} von ${value}.`,
    balanceSummary: (balance, value) => `Auf dem Gutschein sind noch ${balance} von ${value} übrig.`,
    remainder: () => "",
    validUntil: (date) => `Der Gutschein gilt bis ${date}.`,
    howToLabel: "So lösen Sie den Gutschein ein",
    forLabel: "Für",
    fromLabel: "Von",
    dedicationLabel: "Widmung",
    docTitle: (code) => `Geschenkgutschein ${code}`,
    docTitlePrint: (code) => `Geschenkgutschein ${code} – zum Ausdrucken`,
    pdfLang: "de-DE",
  },
  en: {
    title1: "Gift voucher",
    title2: "for handmade ceramics",
    worth: "worth",
    redeemLine: "Redeemable in the online shop and directly at the studio. Also valid for made-to-order pieces.",
    codeLabel: "voucher code",
    tel: "Tel.",
    validUntilShort: (date) => `valid until ${date}`,
    howToBack: (code) =>
      `Enter the code ${code} in your basket in the discount code field; its value will be deducted from the price of your purchase. ` +
      "You can also redeem it directly at the studio.",
    howToSummary: (code) =>
      `Enter the code ${code} in your basket in the discount code field; its value will be deducted from the price of your purchase. ` +
      "You can also redeem it at the studio — just show it on your phone or bring it printed.",
    balanceBack: (balance, value) => `${balance} of ${value} remaining.`,
    balanceSummary: (balance, value) => `${balance} of ${value} remains on the voucher.`,
    remainder: () => "",
    validUntil: (date) => `The voucher is valid until ${date}.`,
    howToLabel: "How to redeem the voucher",
    forLabel: "For",
    fromLabel: "From",
    dedicationLabel: "Message",
    docTitle: (code) => `Gift voucher ${code}`,
    docTitlePrint: (code) => `Gift voucher ${code} — for printing`,
    pdfLang: "en-GB",
  },
}

const copyOf = (input: GiftVoucherPdfInput) => pick(input.locale ?? "cs", PDF_COPY)

/**
 * Věta o zůstatku pod hodnotou je text z Právních údajů — česky, jak ho
 * majitelka napsala. Do cizojazyčného poukazu se nedává (přeložit ho
 * strojově nejde a česká věta uprostřed slovenského PDF by mátla); co se
 * zůstatkem, říká e-mail k poukazu.
 */
const remainderLine = (input: GiftVoucherPdfInput): string =>
  input.remainderNote && (input.locale ?? "cs") === "cs"
    ? PDF_COPY.cs.remainder(input.remainderNote)
    : ""

/** Velikost písma, při které se řádek vejde do šířky (nejvýš `max`). */
const fitTo = (text: string, font: PDFFont, max: number, width: number): number => {
  const natural = font.widthOfTextAtSize(text, 1)
  return natural > 0 ? Math.min(max, width / natural) : max
}

const PAGE_W = 595.28
const PAGE_H = 841.89
const MARGIN = 48
const CONTENT_W = PAGE_W - MARGIN * 2

const hex = (value: string): RGB => {
  const n = parseInt(value.replace("#", ""), 16)
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255)
}

/* Barvy z návrhu NIKOL-design (změřené v náhledu): béžový karton, rezavý nadpis. */
const BEIGE = hex("#eed7b8")
const RUST = hex("#9c3a1f")
const FIELD = hex("#ffffff")
const PAPER = hex("#f5f1ea")
const TEXT = hex("#1a1917")
const MUTED = hex("#6b645c")
const HAIR = hex("#cfc4b6")

type Fonts = { regular: PDFFont; bold: PDFFont; display: PDFFont }
/** Písma a obrázky karty — vkládají se do dokumentu jednou, kreslí se klidně dvakrát. */
type Art = { fonts: Fonts; face: PDFImage }

/** Zalomení textu do šířky (po slovech). */
const wrap = (text: string, font: PDFFont, size: number, width: number): string[] => {
  const lines: string[] = []
  for (const paragraph of String(text).split(/\n+/)) {
    let line = ""
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word
      if (font.widthOfTextAtSize(next, size) <= width || !line) {
        line = next
      } else {
        lines.push(line)
        line = word
      }
    }
    if (line) lines.push(line)
  }
  return lines
}

/** Rozměr karty v bodech na stránce A4 — poměr kartičky 210 × 99 mm. */
const CARD_W = CONTENT_W
const CARD_H = Math.round(CARD_W * (99 / 210))

/*
 * Karta se kreslí ve skutečné velikosti DL (210 × 99 mm) a do cílového
 * obdélníku se jen zmenší maticí. Rozměry níž jsou v pixelech náhledu návrhu
 * (karta 1293 × 615 px), aby šly přeměřit proti předloze jedna k jedné.
 */
const DL_W = (210 / 25.4) * 72
const DL_H = (99 / 25.4) * 72
const PX_W = 1293
const PX_H = 615
const KX = DL_W / PX_W
const KY = DL_H / PX_H
/** Vodorovná poloha z pixelů návrhu. */
const px = (x: number) => x * KX
/** Svislá poloha z pixelů návrhu (návrh měří shora, PDF zdola). */
const py = (y: number) => DL_H - y * KY

/** Velikost písma, při které má text v návrhu danou šířku (v px). */
const sizeForWidth = (font: PDFFont, text: string, widthPx: number) =>
  (widthPx * KX) / font.widthOfTextAtSize(text, 1)

/**
 * Nadpis návrhu je vyšší a užší písmo než Jost: stejně široký řádek má
 * v návrhu verzálky 62 px, Jost 51 px. Jost se proto zvětší a zúží na 83 %
 * — šířka řádku i výška písmen pak sedí na předlohu.
 */
const HEAD_GROW = 1.205
const HEAD_SQUEEZE = 83

/**
 * Text s bílým obrysem jako nadpis v návrhu: nejdřív obrys, přes něj výplň,
 * obojí zúžené na `squeeze` % (Tz).
 */
const drawOutlinedText = (
  page: PDFPage,
  text: string,
  options: {
    x: number
    y: number
    size: number
    font: PDFFont
    color: RGB
    outline: number
    squeeze: number
  }
) => {
  const { outline, squeeze, ...draw } = options
  page.pushOperators(
    pushGraphicsState(),
    setCharacterSqueeze(squeeze),
    setTextRenderingMode(TextRenderingMode.Outline),
    setLineWidth(outline * 2),
    setLineJoin(LineJoinStyle.Round),
    setStrokingRgbColor(OUTLINE.red, OUTLINE.green, OUTLINE.blue)
  )
  page.drawText(text, draw)
  page.pushOperators(popGraphicsState(), pushGraphicsState(), setCharacterSqueeze(squeeze))
  page.drawText(text, draw)
  page.pushOperators(popGraphicsState())
}

/**
 * QR kód vede rovnou do obchodu (přání Matěje 4. 12. 2026). Návrh NIKOL-design
 * měl zkrácený odkaz bit.ly přes starou adresu WordPressu; tenhle jde přímo
 * na stránku obchodu (ověřeno: 200 bez přesměrování). Verze 3 = 29 × 29
 * modulů jako v návrhu, takže je kód stejně velký a stejně hustý.
 */
const SHOP_QR = {
  text: "https://keramickazahrada.cz/cz/store",
  version: 3,
  errorCorrectionLevel: "M",
} as const

/** QR kód jako vektor (čtverečky po řádcích), ať je ostrý v každé velikosti. */
const drawQr = (page: PDFPage, box: { x: number; y: number; size: number }) => {
  const qr = QRCode.create(SHOP_QR.text, {
    version: SHOP_QR.version,
    errorCorrectionLevel: SHOP_QR.errorCorrectionLevel,
  })
  const n = qr.modules.size
  const cell = box.size / n
  for (let row = 0; row < n; row++) {
    let col = 0
    while (col < n) {
      if (!qr.modules.get(row, col)) {
        col++
        continue
      }
      const start = col
      while (col < n && qr.modules.get(row, col)) col++
      /* Přesah o setinu buňky zavře vlasové spáry mezi sousedy v prohlížečích PDF. */
      page.drawRectangle({
        x: box.x + start * cell,
        y: box.y + box.size - (row + 1) * cell - 0.01,
        width: (col - start) * cell + 0.01,
        height: cell + 0.02,
        color: TEXT,
      })
    }
  }
}

/** Smetanově bílý obrys nadpisu (polovina tloušťky tahu) — v návrhu 2,2 px (změřeno na hraně písmen), barva taky z náhledu. */
const HEAD_OUTLINE = px(2.2)
const OUTLINE = hex("#fffee6")

/** Barva loga v návrhu (změřená v náhledu). */
const LOGO_INK = hex("#2e2924")

/**
 * Obkreslená kresba z návrhu (nadpis, logo) na svém místě karty; s `outline`
 * nejdřív obrys, přes něj výplň — jako bílý lem nadpisu v návrhu.
 */
const drawTraced = (
  page: PDFPage,
  shape: TracedShape,
  color: RGB,
  outline?: { color: RGB; width: number }
) => {
  const scale = KX / shape.up
  const at = { x: px(shape.x0), y: py(shape.y0), scale }
  if (outline) {
    page.drawSvgPath(shape.d, {
      ...at,
      color: outline.color,
      borderColor: outline.color,
      /* Tloušťka tahu se zadává v souřadnicích dráhy, ne v bodech. */
      borderWidth: (outline.width * 2) / scale,
      borderLineCap: LineCapStyle.Round,
    })
  }
  page.drawSvgPath(shape.d, { ...at, color })
}

/**
 * Adresa webu pro kontakt na kartě. Z Právních údajů přijde
 * „keramickazahrada.cz“ i s protokolem nebo lomítkem; na kartě je
 * „www.KeramickaZahrada.cz“ jako v návrhu.
 */
const webLabel = (raw: string) => {
  const host = String(raw || "")
    .trim()
    .replace(/^https?:\/\//i, "")
    .replace(/\/+$/, "")
  if (!host) return ""
  const bare = host.replace(/^www\./i, "")
  const shown = bare.toLowerCase() === "keramickazahrada.cz" ? "KeramickaZahrada.cz" : bare
  return `www.${shown}`
}

/**
 * Přední strana kartičky podle návrhu NIKOL-design. Kreslí se do zadaného
 * obdélníku, takže ji umí shrnující poukaz, list k oboustrannému tisku
 * i samotná karta ve velikosti DL — jedna kresba, aby se podoby nerozešly.
 *
 * Prázdná hodnota a kód nechají bílá pole prázdná — tak vypadá vytištěná
 * kartička, do které Lucie píše rukou.
 */
const drawVoucherFront = (
  page: PDFPage,
  art: Art,
  input: GiftVoucherPdfInput,
  box: { x: number; y: number; w: number; h: number }
) => {
  const { fonts } = art
  const t = copyOf(input)
  const scale = box.w / DL_W

  page.pushOperators(
    pushGraphicsState(),
    concatTransformationMatrix(scale, 0, 0, scale, box.x, box.y),
    rectangle(0, 0, DL_W, DL_H),
    clip(),
    endPath()
  )

  page.drawRectangle({ x: 0, y: 0, width: DL_W, height: DL_H, color: BEIGE })
  /* Tvář vpravo nahoře; okraje výřezu jsou vyblednuté do béžové. */
  page.drawImage(art.face, { x: px(420), y: py(300), width: px(873), height: 300 * KY })
  drawTraced(page, LOGO_DESIGN, LOGO_INK)

  /* QR kód drží v návrhu horní hranu (y 239) a je čtvercový. */
  const qrSize = px(141.5)
  drawQr(page, { x: px(1083), y: py(239) - qrSize, size: qrSize })

  if (t.title1 === PDF_COPY.cs.title1 && t.title2 === PDF_COPY.cs.title2) {
    drawTraced(page, HEADLINE_CS, RUST, { color: OUTLINE, width: HEAD_OUTLINE })
  } else {
    /* Překlad nadpisu: Jost zvětšený a zúžený na výšku verzálek návrhu;
       delší řádek se zmenší, ať nevjede pod QR kód. */
    const title1 = t.title1.toUpperCase()
    const title2 = t.title2.toUpperCase()
    const designSize = sizeForWidth(fonts.display, "NA NÁKUP KERAMIKY", 801) * HEAD_GROW
    /* Šířka se počítá po zúžení — proto se dostupná šířka dělí jeho podílem. */
    const headRoom = px(990) / (HEAD_SQUEEZE / 100)
    const titleSize = Math.min(
      fitTo(title1, fonts.display, designSize, headRoom),
      fitTo(title2, fonts.display, designSize, headRoom)
    )
    const head = {
      size: titleSize,
      font: fonts.display,
      color: RUST,
      outline: HEAD_OUTLINE,
      squeeze: HEAD_SQUEEZE,
    }
    drawOutlinedText(page, title1, { ...head, x: px(67), y: py(213) })
    drawOutlinedText(page, title2, { ...head, x: px(67), y: py(318) })
  }

  /* V HODNOTĚ + bílé pole. */
  const worth = t.worth.toUpperCase()
  const worthSize = sizeForWidth(fonts.bold, "V HODNOTĚ", 202)
  page.drawText(worth, {
    x: px(68),
    y: py(402),
    size: fitTo(worth, fonts.bold, worthSize, px(230)),
    font: fonts.bold,
    color: RUST,
  })
  const valueBox = { x: px(310), y: py(419), w: px(466), h: 67 * KY }
  page.drawRectangle({ x: valueBox.x, y: valueBox.y, width: valueBox.w, height: valueBox.h, color: FIELD })
  if (input.value) {
    const size = fitTo(input.value, fonts.display, valueBox.h * 0.62, valueBox.w - px(40))
    page.drawText(input.value, {
      x: valueBox.x + (valueBox.w - fonts.display.widthOfTextAtSize(input.value, size)) / 2,
      y: valueBox.y + (valueBox.h - size * 0.7) / 2,
      size,
      font: fonts.display,
      color: RUST,
    })
  }

  /* Věta o uplatnění a kontakt — velikosti z návrhu, delší text se zmenší. */
  const lineW = px(1157)
  const redeemSize = sizeForWidth(
    fonts.bold,
    "Poukaz můžete uplatnit na e-shopu i přímo v dílně. Poukaz se vztahuje i na zakázkovou výrobu.",
    1157
  )
  page.drawText(t.redeemLine, {
    x: px(68),
    y: py(462),
    size: fitTo(t.redeemLine, fonts.bold, redeemSize, lineW),
    font: fonts.bold,
    color: RUST,
  })
  const contact = [
    input.sellerName,
    input.sellerAddress,
    input.sellerPhone ? `${t.tel} ${input.sellerPhone}` : "",
    webLabel(input.sellerWeb),
  ]
    .filter(Boolean)
    .join(", ")
  const contactSize = sizeForWidth(
    fonts.bold,
    "Lucie Polanská, Putim 229, 39701 Písek, tel. 775 211578, www.KeramickaZahrada.cz",
    1157
  )
  page.drawText(contact, {
    x: px(68),
    y: py(513),
    size: fitTo(contact, fonts.bold, contactSize, lineW),
    font: fonts.bold,
    color: TEXT,
  })

  /* Dole vpravo „kód poukazu“ a bílé pole, vlevo platnost (jen elektronicky). */
  const smallSize = sizeForWidth(fonts.bold, "kód poukazu", 154)
  page.drawText(t.codeLabel, {
    x: px(998) - fonts.bold.widthOfTextAtSize(t.codeLabel, smallSize),
    y: py(565),
    size: smallSize,
    font: fonts.bold,
    color: RUST,
  })
  const codeBox = { x: px(1008), y: py(573), w: px(217), h: 31 * KY }
  page.drawRectangle({ x: codeBox.x, y: codeBox.y, width: codeBox.w, height: codeBox.h, color: FIELD })
  if (input.code) {
    const size = fitTo(input.code, fonts.bold, codeBox.h * 0.66, codeBox.w - px(16))
    page.drawText(input.code, {
      x: codeBox.x + (codeBox.w - fonts.bold.widthOfTextAtSize(input.code, size)) / 2,
      y: codeBox.y + (codeBox.h - size * 0.7) / 2,
      size,
      font: fonts.bold,
      color: TEXT,
    })
  }
  if (input.validUntil) {
    page.drawText(t.validUntilShort(input.validUntil), {
      x: px(68),
      y: py(565),
      size: smallSize,
      font: fonts.bold,
      color: RUST,
    })
  }

  page.pushOperators(popGraphicsState())
}

/**
 * Rubová strana kartičky: komu, od koho, věnování a jak se poukaz uplatní.
 *
 * Má smysl jen u listu k tisku — na jednostránkovém poukazu tohle všechno
 * stojí pod kartou a nikdo nic neotáčí. Dlouhé věnování se tu nesmí
 * rozlézt přes okraj, takže se pod podlahou přestane kreslit.
 */
const drawVoucherBack = (
  page: PDFPage,
  fonts: Fonts,
  input: GiftVoucherPdfInput,
  box: { x: number; y: number; w: number; h: number }
) => {
  page.drawRectangle({
    x: box.x,
    y: box.y,
    width: box.w,
    height: box.h,
    color: BEIGE,
    borderColor: HAIR,
    borderWidth: 0.6,
  })

  const t = copyOf(input)
  const padX = 30
  const innerX = box.x + padX
  const innerW = box.w - padX * 2

  /*
   * Návod, jak poukaz uplatnit, se sází ZDOLA.
   *
   * Nahoře je věnování, které píše zákazník a může být dlouhé (až 500
   * znaků). Kdyby se kreslilo shora dolů a návod po něm, dlouhé věnování by
   * návod vytlačilo z kartičky — a bez něj je z poukazu jen papír s číslem.
   * Proto se nejdřív spočítá, kolik místa návod potřebuje, a věnování
   * dostane to, co zbude.
   */
  const bottom: Array<{ text: string; size: number; font: PDFFont; color: RGB }> = []
  const push = (text: string, size: number, font: PDFFont, color: RGB) => {
    for (const part of wrap(text, font, size, innerW)) {
      bottom.push({ text: part, size, font, color })
    }
  }
  push(t.howToBack(input.code), 9.5, fonts.regular, TEXT)
  if (input.balance) {
    push(t.balanceBack(input.balance, input.value), 9.5, fonts.bold, TEXT)
  }
  if (remainderLine(input)) {
    push(remainderLine(input), 8.5, fonts.regular, MUTED)
  }
  push(t.validUntil(input.validUntil), 8.5, fonts.regular, MUTED)

  const LEAD = 1.45
  const bottomH = bottom.reduce((sum, row) => sum + row.size * LEAD, 0) + 13
  /* Spodek karty: kontakt, nad ním návod — a teprve nad tím smí být věnování. */
  const bottomTop = box.y + 30 + bottomH
  const floor = bottomTop + 20
  let y = box.y + box.h - 34

  const line = (value: string, size: number, font: PDFFont, color: RGB, lead = LEAD) => {
    for (const part of wrap(value, font, size, innerW)) {
      if (y < floor) return
      page.drawText(part, { x: innerX, y, size, font, color })
      y -= size * lead
    }
  }
  const label = (value: string) => {
    if (y < floor) return
    page.drawText(value.toUpperCase(), {
      x: innerX,
      y,
      size: 7.5,
      font: fonts.regular,
      color: MUTED,
    })
    y -= 13
  }

  if (input.recipientName) {
    label(t.forLabel)
    line(input.recipientName, 13, fonts.bold, TEXT)
    y -= 4
  }
  if (input.buyerName) {
    label(t.fromLabel)
    line(input.buyerName, 11, fonts.regular, TEXT)
    y -= 4
  }
  if (input.dedication) {
    label(t.dedicationLabel)
    line(input.dedication, 11, fonts.regular, TEXT, 1.5)
    y -= 4
  }

  if (input.recipientName || input.buyerName || input.dedication) {
    page.drawLine({
      start: { x: innerX, y: bottomTop + 12 },
      end: { x: innerX + innerW, y: bottomTop + 12 },
      thickness: 0.6,
      color: HAIR,
    })
  }

  /* Spodní blok: nadpis a za ním předpočítané řádky návodu. */
  y = bottomTop
  page.drawText(t.howToLabel.toUpperCase(), {
    x: innerX,
    y,
    size: 7.5,
    font: fonts.regular,
    color: MUTED,
  })
  y -= 13
  for (const row of bottom) {
    page.drawText(row.text, { x: innerX, y, size: row.size, font: row.font, color: row.color })
    y -= row.size * LEAD
  }

  /* Kontakt dole, ať je karta použitelná i sama o sobě. */
  const contact = [input.sellerName, input.sellerPhone, input.sellerWeb]
    .filter(Boolean)
    .join("  ·  ")
  page.drawText(wrap(contact, fonts.regular, 8, innerW)[0] ?? "", {
    x: innerX,
    y: box.y + 18,
    size: 8,
    font: fonts.regular,
    color: MUTED,
  })
}

/**
 * Značky pro střih — čtyři rohy, krátké vlasové čárky kousek od karty.
 * Bez nich se karta na A4 stříhá od oka a hrana nikdy nesedí.
 */
const drawCropMarks = (
  page: PDFPage,
  box: { x: number; y: number; w: number; h: number }
) => {
  const gap = 6
  const len = 12
  const corners = [
    { x: box.x, y: box.y, sx: -1, sy: -1 },
    { x: box.x + box.w, y: box.y, sx: 1, sy: -1 },
    { x: box.x, y: box.y + box.h, sx: -1, sy: 1 },
    { x: box.x + box.w, y: box.y + box.h, sx: 1, sy: 1 },
  ]
  for (const corner of corners) {
    page.drawLine({
      start: { x: corner.x + corner.sx * gap, y: corner.y },
      end: { x: corner.x + corner.sx * (gap + len), y: corner.y },
      thickness: 0.5,
      color: HAIR,
    })
    page.drawLine({
      start: { x: corner.x, y: corner.y + corner.sy * gap },
      end: { x: corner.x, y: corner.y + corner.sy * (gap + len) },
      thickness: 0.5,
      color: HAIR,
    })
  }
}

const embedArt = async (doc: PDFDocument): Promise<Art> => {
  const font = (base64: string) => doc.embedFont(Buffer.from(base64, "base64"), { subset: true })
  return {
    fonts: {
      regular: await font(REDHAT_REGULAR_BASE64),
      bold: await font(REDHAT_SEMIBOLD_BASE64),
      display: await font(JOST_BOLD_BASE64),
    },
    face: await doc.embedJpg(Buffer.from(FACE_JPG_BASE64, "base64")),
  }
}

/** Když poukaz datum vzniku nenese, ať je aspoň stálé (viz `issuedAt`). */
const FALLBACK_STAMP = new Date("2026-10-30T00:00:00.000Z")

const setMeta = (doc: PDFDocument, input: GiftVoucherPdfInput, title: string) => {
  doc.setTitle(title)
  doc.setAuthor(input.sellerName)
  doc.setCreator("Keramická zahrada")
  doc.setProducer("Keramická zahrada")
  doc.setLanguage(copyOf(input).pdfLang)
  const issued = input.issuedAt ? new Date(input.issuedAt) : null
  const stamp = issued && !Number.isNaN(issued.getTime()) ? issued : FALLBACK_STAMP
  doc.setCreationDate(stamp)
  doc.setModificationDate(stamp)
}

/**
 * Poukaz k oboustrannému tisku — dvě stránky A4, na každé jedna strana
 * kartičky (30. 10. 2026, přání majitelky).
 *
 * Shrnující poukaz výš má kartu nahoře a pod ní vysvětlení pro kupujícího;
 * tenhle soubor je naopak rovnou dárek: vytisknout oboustranně, vystřihnout
 * podle značek a je z toho kartička s kódem, jakou má dílna vytištěnou.
 *
 * Karta je na obou stránkách přesně uprostřed — svisle i vodorovně. Tím
 * sedne rub na líc bez ohledu na to, jestli tiskárna otáčí po delší, nebo
 * po kratší hraně; kdyby byla jen vycentrovaná vodorovně, jedno z těch
 * dvou nastavení by rub posunulo.
 */
export const generateGiftVoucherPrintPdf = async (
  input: GiftVoucherPdfInput
): Promise<Uint8Array> => {
  const doc = await PDFDocument.create({ updateMetadata: false })
  doc.registerFontkit(fontkit)
  const art = await embedArt(doc)
  setMeta(doc, input, copyOf(input).docTitlePrint(input.code))

  const box = {
    x: (PAGE_W - CARD_W) / 2,
    y: (PAGE_H - CARD_H) / 2,
    w: CARD_W,
    h: CARD_H,
  }

  const front = doc.addPage([PAGE_W, PAGE_H])
  drawCropMarks(front, box)
  drawVoucherFront(front, art, input, box)

  const back = doc.addPage([PAGE_W, PAGE_H])
  drawCropMarks(back, box)
  drawVoucherBack(back, art.fonts, input, box)

  return doc.save({ useObjectStreams: false })
}

/**
 * Jen karta ve skutečné velikosti DL (210 × 99 mm), bez A4 kolem. Bez
 * hodnoty a kódu zůstanou pole prázdná — podoba vytištěné kartičky.
 */
export const generateGiftVoucherCardPdf = async (
  input: GiftVoucherPdfInput
): Promise<Uint8Array> => {
  const doc = await PDFDocument.create({ updateMetadata: false })
  doc.registerFontkit(fontkit)
  const art = await embedArt(doc)
  setMeta(doc, input, copyOf(input).docTitle(input.code).trim())
  const page = doc.addPage([DL_W, DL_H])
  drawVoucherFront(page, art, input, { x: 0, y: 0, w: DL_W, h: DL_H })
  return doc.save({ useObjectStreams: false })
}

export const generateGiftVoucherPdf = async (
  input: GiftVoucherPdfInput
): Promise<Uint8Array> => {
  const doc = await PDFDocument.create({ updateMetadata: false })
  doc.registerFontkit(fontkit)
  const art = await embedArt(doc)
  const { fonts } = art
  const t = copyOf(input)
  setMeta(doc, input, t.docTitle(input.code))

  const page: PDFPage = doc.addPage([PAGE_W, PAGE_H])
  page.drawRectangle({ x: 0, y: 0, width: PAGE_W, height: PAGE_H, color: PAPER })

  /* ---- Karta (poměr vytištěné kartičky 210 × 99 mm) ---- */
  const cardX = MARGIN
  const cardY = PAGE_H - MARGIN - CARD_H
  drawVoucherFront(page, art, input, {
    x: cardX,
    y: cardY,
    w: CARD_W,
    h: CARD_H,
  })
  /* ---- Pod kartou: komu, od koho, věnování, jak uplatnit ---- */
  let y = cardY - 34
  /* Dlouhé věnování nesmí natéct do patičky — pod touhle hranicí se nekreslí. */
  const FLOOR = MARGIN + 70
  const line = (value: string, size: number, font: PDFFont, color: RGB, lead = 1.5) => {
    for (const part of wrap(value, font, size, CONTENT_W)) {
      if (y < FLOOR) return
      page.drawText(part, { x: MARGIN, y, size, font, color })
      y -= size * lead
    }
  }
  const label = (value: string) => {
    if (y < FLOOR) return
    page.drawText(value.toUpperCase(), { x: MARGIN, y, size: 8, font: fonts.regular, color: MUTED })
    y -= 16
  }

  if (input.recipientName || input.buyerName || input.dedication) {
    if (input.recipientName) {
      label(t.forLabel)
      line(input.recipientName, 14, fonts.bold, TEXT)
      y -= 6
    }
    if (input.buyerName) {
      label(t.fromLabel)
      line(input.buyerName, 12, fonts.regular, TEXT)
      y -= 6
    }
    if (input.dedication) {
      label(t.dedicationLabel)
      line(input.dedication, 12, fonts.regular, TEXT, 1.6)
      y -= 6
    }
    if (y >= FLOOR) {
      page.drawLine({
        start: { x: MARGIN, y: y + 6 },
        end: { x: PAGE_W - MARGIN, y: y + 6 },
        thickness: 0.6,
        color: HAIR,
      })
    }
    y -= 20
  }

  label(t.howToLabel)
  line(t.howToSummary(input.code), 11, fonts.regular, TEXT)
  y -= 8
  if (input.balance) {
    line(t.balanceSummary(input.balance, input.value), 11, fonts.bold, TEXT)
    y -= 4
  }
  if (remainderLine(input)) {
    line(remainderLine(input), 10.5, fonts.regular, MUTED)
    y -= 4
  }
  line(t.validUntil(input.validUntil), 10.5, fonts.regular, MUTED)

  /* ---- Patička ---- */
  const footerY = MARGIN + 34
  page.drawLine({
    start: { x: MARGIN, y: footerY + 22 },
    end: { x: PAGE_W - MARGIN, y: footerY + 22 },
    thickness: 0.6,
    color: HAIR,
  })
  const contact = [input.sellerName, input.sellerPhone, input.sellerEmail, input.sellerWeb]
    .filter(Boolean)
    .join("  ·  ")
  page.drawText(contact, { x: MARGIN, y: footerY + 6, size: 9, font: fonts.regular, color: MUTED })
  if (input.voucherUrl) {
    page.drawText(wrap(input.voucherUrl, fonts.regular, 7.5, CONTENT_W)[0] ?? "", {
      x: MARGIN,
      y: footerY - 8,
      size: 7.5,
      font: fonts.regular,
      color: MUTED,
    })
  }

  return doc.save({ useObjectStreams: false })
}

/**
 * Údaje pro PDF z uloženého poukazu — jedno místo pro e-mail, administraci
 * i stránku poukazu, aby se tytéž tři cesty nerozešly v tom, co na poukazu
 * stojí. Fakta o prodávající se berou z Právních údajů (stejně jako je nese
 * web a dokumenty), ne z konstant v kódu.
 */
export const giftVoucherPdfInputFor = async (
  container: MedusaContainer,
  voucher: any,
  /** Jazyk poukazu; bez něj jazyk objednávky, ze které poukaz vznikl. */
  locale?: EmailLocale | null
): Promise<GiftVoucherPdfInput> => {
  const { facts } = await getLegalFacts(container)
  const lang = locale ?? (await giftVoucherLocale(container, voucher))
  const value = Number(voucher.initial_value)
  const balance = Number(voucher.balance)
  return {
    locale: lang,
    voucherId: String(voucher.id),
    code: formatVoucherCode(voucher.code),
    value: formatVoucherCzk(value, lang),
    /* Zůstatek jen když se liší — na nedotčeném poukazu by to byl šum. */
    balance: balance < value ? formatVoucherCzk(balance, lang) : null,
    validUntil: formatVoucherDate(voucher.valid_until, lang),
    /* Datum vzniku poukazu, ne čas vystavení PDF — viz `issuedAt`. */
    issuedAt: voucher.created_at ? new Date(voucher.created_at).toISOString() : null,
    recipientName: voucher.recipient_name ?? null,
    buyerName: voucher.buyer_name ?? null,
    dedication: voucher.dedication ?? null,
    voucherUrl: giftVoucherLink(voucher.id) || null,
    sellerName: String(facts["seller.name"] ?? ""),
    sellerAddress: String(facts["seller.address"] ?? ""),
    sellerPhone: String(facts["seller.phone"] ?? ""),
    sellerEmail: String(facts["seller.email"] ?? ""),
    sellerWeb: String(facts["seller.web"] ?? ""),
    remainderNote: String(facts["voucher.remainder"] ?? "") || null,
  }
}

/**
 * Jazyk poukazu = jazyk objednávky, ze které vznikl (koupě v obchodě na
 * /sk, /pl, /de). Poukaz z administrace (Poukazy → nový) objednávku nemá
 * a zůstává česky — prodává ho Lucie osobně, česky.
 */
export const giftVoucherLocale = async (
  container: MedusaContainer,
  voucher: { order_id?: string | null } | null | undefined
): Promise<EmailLocale> =>
  voucher?.order_id ? emailLocaleForOrder(container, voucher.order_id) : "cs"

/** Název souboru ke stažení — bez diakritiky a bez mezer v kódu. */
export const giftVoucherPdfFilename = (code: string): string =>
  `darkovy-poukaz-${String(code).replace(/[^0-9A-Za-z-]/g, "")}.pdf`

/** Totéž pro list k oboustrannému tisku — poznat je musí na první pohled. */
export const giftVoucherPrintPdfFilename = (code: string): string =>
  `darkovy-poukaz-${String(code).replace(/[^0-9A-Za-z-]/g, "")}-k-tisku.pdf`

/**
 * Uloží poukaz do úložiště a vrátí přílohu e-mailu, nebo null.
 *
 * Stejně jako pozvánka na kurz: R2 umí pevný klíč, takže tentýž poukaz má
 * stálou adresu a podruhé se nenahrává. Lokální disk v sandboxu pevný klíč
 * neumí → obyčejný upload přes modul souborů.
 */
export const storeGiftVoucherPdf = async (
  container: MedusaContainer,
  input: GiftVoucherPdfInput,
  /** „print" = list k oboustrannému tisku; jinak shrnující poukaz. */
  variant: "summary" | "print" = "summary"
): Promise<EmailAttachmentRef | null> => {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER)
  const print = variant === "print"
  const filename = print
    ? giftVoucherPrintPdfFilename(input.code)
    : giftVoucherPdfFilename(input.code)
  const bytes = print
    ? await generateGiftVoucherPrintPdf(input)
    : await generateGiftVoucherPdf(input)
  const provider = resolveFixedKeyProvider(container)
  if (!provider) {
    const fileModule = container.resolve(Modules.FILE) as any
    const [file] = await fileModule.createFiles([
      {
        filename,
        mimeType: "application/pdf",
        content: Buffer.from(bytes).toString("base64"),
        access: "private",
      },
    ])
    if (!file?.url) {
      logger.warn(`[poukazy] PDF poukazu ${input.code} se nepodařilo uložit — e-mail půjde bez přílohy.`)
      return null
    }
    return { filename, url: file.url }
  }
  const safeId = String(input.voucherId).replace(/[^0-9A-Za-z_-]/g, "")
  const stem = print ? "poukaz-k-tisku" : "poukaz"
  const key = `gift-vouchers/${safeId}/${stem}-${sha256Hex(bytes).slice(0, 8)}.pdf`
  const url = (await provider.objectExistsAtKey(key, PRIVATE_DOC))
    ? provider.urlForKey(key, PRIVATE_DOC)
    : (await provider.putObjectAtKey(key, bytes, "application/pdf", PRIVATE_DOC)).url
  return { filename, url }
}
