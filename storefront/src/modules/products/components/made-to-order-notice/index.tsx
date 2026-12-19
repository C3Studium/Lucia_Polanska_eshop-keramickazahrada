"use client"

import { EditableText, TextShown, TextSlot } from "@c3studium/valecms/texts"
import { madeToOrderBadgeText } from "@lib/util/made-to-order"
import { LEGAL_LINKS } from "@modules/checkout/components/legal-consent/labels"
import LocalizedClientLink from "@modules/common/components/localized-client-link"
import { STITEK_TEXTY, stitekZakazky } from "@lib/util/made-to-order"
import { useTexts } from "@lib/context/texty"

import styles from "./style.module.scss"

/**
 * Poučení u zakázkové výroby na stránce produktu (audit § 2 a § 0, § 1820
 * odst. 1 písm. j) OZ): výjimka z práva odstoupit (§ 1837 písm. d) OZ) a
 * nevratnost zálohy po zahájení výroby (Z5) platí jen tehdy, když o nich
 * zákazník ví PŘEDEM — proto přímo u ceny, ne až v záložce „Doprava a
 * vrácení". V pokladně to pak ještě potvrdí zaškrtnutím (Z10).
 *
 * Zobrazuje se u produktu se zapnutým profilem výroby NEBO v kategorii
 * Zakázková výroba (dnes se ty dvě sady nepřekrývají, viz `lib/util/commission`).
 * Záloha a lhůta jsou z profilu — bez profilu se vynechají, nic se nevymýšlí.
 */

const TERMS_ANCHOR = LEGAL_LINKS.termsMadeToOrder

type TermsProps = {
  /** Záloha v % z profilu výroby (přepis u provedení má přednost). */
  depositPercentage?: number | null
  /** Nejdelší lhůta ve dnech od zahájení výroby (Z9). */
  maxDays?: number | null
  /** Cena po domluvě — procento zálohy se neuvádí, není z čeho počítat. */
  priceOnRequest?: boolean
}

/**
 * Štítek pod cenou: „Na zakázku · záloha 25 % · výroba do 42 dnů · bez
 * 14denní lhůty na vrácení".
 */
export function MadeToOrderBadge({
  depositPercentage,
  maxDays,
  priceOnRequest,
}: TermsProps) {
  /* Skladba štítku i jeho části se mění v administraci; prázdná část
     z řádku sama vypadne (`slozStitek`). */
  const texty = useTexts(...STITEK_TEXTY)
  const popisek = stitekZakazky(texty, { depositPercentage, maxDays, priceOnRequest })

  if (!popisek) return null

  return (
    <>
      <LocalizedClientLink
        href={TERMS_ANCHOR}
        className={styles.badge}
        title="Výrobek podle vašeho zadání nelze vrátit ve 14denní lhůtě (§ 1837 písm. d) občanského zákoníku) a záloha se po zahájení výroby nevrací. Více v obchodních podmínkách."
        target="_blank"
        rel="noopener"
        data-testid="made-to-order-badge"
      >
        {popisek}
      </LocalizedClientLink>
      <TextSlot ids={STITEK_TEXTY} />
    </>
  )
}

/** Věta u tlačítka „Přidat do košíku". */
export function MadeToOrderAddNotice() {
  /* Věty z administrace (Právní věci a texty → Texty obchodu). */
  return (
    <p className={styles.notice} data-testid="made-to-order-add-notice">
      Tenhle kus vyrobíme na zakázku přímo pro vás, a proto ho nelze vrátit ve
      14denní lhůtě (§ 1837 písm. d) OZ); záloha se po zahájení výroby nevrací.
      Před odesláním objednávky to ještě potvrdíte. Podrobnosti v{" "}
      <LocalizedClientLink href={TERMS_ANCHOR} target="_blank" rel="noopener">
        obchodních podmínkách
      </LocalizedClientLink>
      .
    </p>
  )
}

/**
 * Čtyři kroky zakázky — totéž, co bod 05 PDF Potvrzení zakázky
 * (`potvrzeni-zakazky.html`), aby zákazník četl před objednávkou to, co pak
 * dostane v příloze. Lhůta dokončení jen s profilem (Z9); bez něj krok říká,
 * že lhůta bude v potvrzení zakázky.
 */
export const madeToOrderSteps = (maxDays?: number | null) =>
  [
    { title: "zakazka.krok_zahajeni_nazev", text: "zakazka.krok_zahajeni" },
    {
      title: "zakazka.krok_dokonceni_nazev",
      /* Lhůta se dosadí za `{{dny}}`; bez profilu platí znění bez lhůty —
         slibovat termín, který nikdo nezná, by bylo horší než mlčet. */
      text: maxDays ? "zakazka.krok_dokonceni" : "zakazka.krok_dokonceni_bez_lhuty",
    },
    { title: "zakazka.krok_schvaleni_nazev", text: "zakazka.krok_schvaleni" },
    { title: "zakazka.krok_odeslani_nazev", text: "zakazka.krok_odeslani" },
  ] as const

/** Blok „Jak zakázka probíhá" pod tlačítkem. */
export function MadeToOrderSteps({ maxDays }: Pick<TermsProps, "maxDays">) {
  /* Znění kroků z administrace (Právní věci a texty → Texty obchodu) —
     právě tady se mění lhůta, která je na plastiky krátká. */
  const kroky = madeToOrderSteps(maxDays)
  const vetyKroku = kroky.flatMap((krok) => [krok.title, krok.text])

  /* Bez kroků i bez věty o zrušení není co ukazovat. Vypnutý krok z výpisu
     zmizí celý — číslovaný seznam s prázdnou položkou vypadá jako chyba. */
  return (
    <TextShown ids={[...vetyKroku, "zakazka.kroky_zruseni", "zakazka.kroky_nadpis"]}>
    <section
      className={styles.steps}
      aria-labelledby="made-to-order-steps-title"
      data-testid="made-to-order-steps"
    >
      <TextShown id="zakazka.kroky_nadpis">
        <p id="made-to-order-steps-title" className={styles.stepsTitle}>
          <EditableText id="zakazka.kroky_nadpis" />
        </p>
      </TextShown>
      <TextShown ids={vetyKroku}>
        <ol className={styles.stepsList}>
          {kroky.map((krok) => (
            <TextShown key={krok.title} ids={[krok.title, krok.text]}>
              <li>
                <TextShown id={krok.title}>
                  <strong>
                    <EditableText id={krok.title} />.
                  </strong>
                </TextShown>{" "}
                <EditableText id={krok.text} values={{ dny: maxDays }} />
              </li>
            </TextShown>
          ))}
        </ol>
      </TextShown>
      <TextSlot ids={["zakazka.krok_dokonceni", "zakazka.krok_dokonceni_bez_lhuty"]} />
      {/* Odkaz na podmínky patří k té větě; bez ní nemá kde stát. */}
      <TextShown id="zakazka.kroky_zruseni">
        <p className={styles.stepsTerms}>
          <EditableText id="zakazka.kroky_zruseni" />{" "}
          <LocalizedClientLink href={TERMS_ANCHOR} target="_blank" rel="noopener">
            <EditableText id="products.made_to_order_notice_1" />
          </LocalizedClientLink>
          .
        </p>
      </TextShown>
    </section>
    </TextShown>
  )
}

/** Stejná věta pro panel „Vyrábí se na zakázku" (`MadeToOrderPanel`). */
export const MADE_TO_ORDER_NO_RETURN =
  "Zboží vyrobené na zakázku nelze vrátit ve 14denní lhůtě (§ 1837 písm. d) OZ); záloha se po zahájení výroby nevrací."
