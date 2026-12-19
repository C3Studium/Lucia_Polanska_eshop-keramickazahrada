"use client"

import { EditableText, TextShown, TextSlot, type TextId } from "@c3studium/valecms/texts"
import { useId } from "react"

import {
  depositPercentageFor,
  productionMaxDaysFor,
  productionTimeLabel,
  type ProductionProfile,
} from "@lib/util/made-to-order"
import { convertToLocale } from "@lib/util/money"

import styles from "./style.module.scss"

type MadeToOrderPanelProps = {
  profile: ProductionProfile
  variantId?: string | null
  /** Unit price of the selected variant, so the deposit can be shown as an amount. */
  unitAmount?: number | null
  currencyCode: string
  /**
   * Cena po domluvě: kus jde do košíku za 0 Kč a cenu Lucie pošle e-mailem
   * až po objednávce. Procento zálohy se pak neuvádí — počítalo by se z nuly.
   */
  priceOnRequest?: boolean
}

/**
 * Tells the customer, before they commit, that this piece is made for them: how long it takes
 * and what they pay now. The deposit percentage is the backend's — a variant's override beats
 * the product default — but the *amount* shown is derived only for display; the checkout never
 * re-derives it (§4.3 reads the API's figures).
 *
 * Deliberately information-only: the description of the piece (and its photos) is written in
 * the cart, next to the deposit chooser, so the product page stays a decision, not a form.
 */
export default function MadeToOrderPanel({
  profile,
  variantId,
  unitAmount,
  currencyCode,
  priceOnRequest = false,
}: MadeToOrderPanelProps) {
  const fieldId = useId()
  const leadTime = productionTimeLabel(profile)
  /* Z9: lhůta běží od zahájení výroby (e-mail „Zakázka je ve výrobě"), ne od
     objednání — proto „do N dnů od zahájení", rozpětí z profilu jen jako „obvykle". */
  const maxDays = productionMaxDaysFor(profile, variantId)
  const depositPercentage = depositPercentageFor(profile, variantId)
  const depositAmount =
    depositPercentage != null && unitAmount != null
      ? Math.round((unitAmount * depositPercentage) / 100)
      : null

  /*
   * Celý panel se skládá z vět, které si majitelka mění ve Studiu (Texty
   * obchodu). Prázdná věta se nevykreslí — tak se projeví vypínač.
   */
  const lhuta: TextId | null = maxDays
    ? "zakazka.panel_lhuta"
    : leadTime
      ? "zakazka.panel_lhuta_rozmezi"
      : null
  /*
   * Cena po domluvě: procento ani částka zálohy tu nemají co dělat — obojí
   * vychází z ceny, kterou teprve domluvíme. Místo toho se řekne pořadí:
   * nejdřív cena, pak záloha (nebo rovnou celá částka).
   */
  const zaloha: TextId | null = priceOnRequest
    ? "zakazka.panel_zaloha_po_domluve"
    : depositPercentage != null
      ? "zakazka.panel_zaloha"
      : null

  /* Prázdný panel se nekreslí vůbec — rámeček bez vět je jen rámeček. */
  return (
    <TextShown
      ids={[
        "zakazka.panel_nadpis",
        ...(lhuta ? [lhuta] : []),
        ...(zaloha ? [zaloha] : []),
        "zakazka.panel_kosik",
        "zakazka.panel_bez_vraceni",
      ]}
    >
      <section className={styles.root} aria-labelledby={`${fieldId}-title`}>
        <TextShown id="zakazka.panel_nadpis">
          <p className={styles.eyebrow} id={`${fieldId}-title`}>
            <EditableText id="zakazka.panel_nadpis" />
          </p>
        </TextShown>

        {lhuta ? (
          <EditableText
            as="p"
            id={lhuta}
            className={styles.lead}
            values={{
              dny: maxDays,
              obvykle:
                leadTime && leadTime !== `do ${maxDays} dní` ? ` (obvykle ${leadTime})` : "",
              rozmezi: leadTime,
            }}
          />
        ) : null}
        <TextSlot ids={["zakazka.panel_lhuta", "zakazka.panel_lhuta_rozmezi"]} className={styles.lead} />

        {zaloha ? (
          <EditableText
            as="p"
            id={zaloha}
            className={styles.deposit}
            data-testid={priceOnRequest ? "made-to-order-deposit-on-request" : undefined}
            values={{
              procento: depositPercentage,
              castka:
                depositAmount != null
                  ? ` — ${convertToLocale({ amount: depositAmount, currency_code: currencyCode })}`
                  : "",
            }}
          />
        ) : null}
        <TextSlot ids={["zakazka.panel_zaloha", "zakazka.panel_zaloha_po_domluve"]} className={styles.deposit} />

        <EditableText as="p" id="zakazka.panel_kosik" className={styles.lead} />

        {/* Poučení o vyloučení odstoupení PŘED objednávkou (§ 1820 odst. 1
            písm. j) OZ) — v pokladně ho zákazník ještě potvrdí zaškrtnutím. */}
        <EditableText
          as="p"
          id="zakazka.panel_bez_vraceni"
          className={styles.lead}
          data-testid="made-to-order-no-return"
        />
      </section>
    </TextShown>
  )
}
