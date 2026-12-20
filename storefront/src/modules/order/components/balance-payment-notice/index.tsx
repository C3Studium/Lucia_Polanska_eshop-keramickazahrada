"use client"

/*
 * Klientská komponenta (13. 11. 2026): bere znění z kontextu (`EditableText`).
 * Bez téhle direktivy ji serverová stránka potvrzení (order/[id]/confirmed) i návrat
 * ze zrušené platby (payment/[sessionId]/canceled) volaly na serveru a obě od 9. 11.
 * padaly na „Application error": zákazník po zaplacení viděl chybu místo potvrzení.
 */
import { EditableText, TextSlot } from "@c3studium/valecms/texts"
import { useEffect, useState, type ReactNode } from "react"

import styles from "./style.module.scss"

/**
 * Výsledky, se kterými se zákazník vrací z platby zakázky přes e-mail —
 * doplatek (§4.6) i záloha nebo celá částka po „Domluvené ceně" (cena po
 * domluvě). Texty jsou proto neutrální: neříkají, o jakou platbu šlo.
 *
 * `paid` / `zruseno` / `ceka` posílá ComGate na stránku objednávky po platbě;
 * `chyba` / `neplatny-odkaz` posílá backendová pay-balance route při chybě.
 */
/* Věty z Textů obchodu. Chybová hláška zůstává v kódu schválně: ta má
   popisovat příčinu, ne tón obchodu. */
const ZPRAVY: Record<string, { tone: "ok" | "warn"; text: ReactNode }> = {
  paid: { tone: "ok", text: <EditableText id="objednavka.doplatek_prisel" /> },
  zruseno: { tone: "warn", text: <EditableText id="objednavka.doplatek_zrusen" /> },
  ceka: { tone: "warn", text: <EditableText id="objednavka.doplatek_zpracovava" /> },
  chyba: {
    tone: "warn",
    text: "Platbu se nepovedlo otevřít. Napište mi prosím, ať to spolu vyřešíme.",
  },
  "neplatny-odkaz": { tone: "warn", text: <EditableText id="objednavka.doplatek_odkaz_neplati" /> },
}

export default function BalancePaymentNotice({
  outcome,
  inline = false,
}: {
  outcome?: string
  /** Inside OrderStateShell the page already provides the margins. */
  inline?: boolean
}) {
  const message = outcome ? ZPRAVY[outcome] : undefined
  /* Toast u kraje (19. 12. 2026): na stránce objednávky už ne pruh přes celou
     šířku pod navigací, ale bublina vpravo nahoře; úspěch sám zmizí. */
  const [open, setOpen] = useState(true)
  const autoHide = !inline && message?.tone === "ok"
  useEffect(() => {
    if (!autoHide) return
    const t = window.setTimeout(() => setOpen(false), 9000)
    return () => window.clearTimeout(t)
  }, [autoHide])

  if (!message || !open) {
    return (
      <TextSlot
        ids={[
          "objednavka.doplatek_prisel",
          "objednavka.doplatek_zrusen",
          "objednavka.doplatek_zpracovava",
          "objednavka.doplatek_odkaz_neplati",
          "objednavka.podrobnosti_email",
        ]}
        className={`${styles.notice} ${styles.inline} ${styles.ok}`}
      />
    )
  }

  const tone = message.tone === "ok" ? styles.ok : styles.warn

  if (inline) {
    return (
      <p className={`${styles.notice} ${styles.inline} ${tone}`} role="status">
        {message.text}
      </p>
    )
  }

  return (
    <div className={`${styles.toast} ${tone}`} role="status">
      <p>{message.text}</p>
      <button
        type="button"
        className={styles.close}
        aria-label="Zavřít"
        onClick={() => setOpen(false)}
      >
        ×
      </button>
    </div>
  )
}
