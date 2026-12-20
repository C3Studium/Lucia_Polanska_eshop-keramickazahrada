"use client"

import { EditableText, TextSlot, useTextAsked, type TextId } from "@c3studium/valecms/texts"
import { useScrollLock } from "@lib/hooks/use-scroll-lock"
import {
  AnimatePresence,
  motion,
  type Variants,
} from "framer-motion"
import { updateRegion } from "@lib/data/cart"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { createPortal } from "react-dom"

import {
  createCourseReservation,
  joinCourseWaitlist,
  listCourseTerms,
  quoteCourseTerm,
  type CourseQuote,
  type CourseTerm,
} from "@lib/data/courses"
import { FALLBACK_FACTS, type LegalFacts } from "@lib/legal/facts"
import { renderInline } from "@lib/legal/inline"
import { pragueDayKey } from "@lib/util/course-calendar"
import {
  COURSE_BUTTON_LABEL,
  LEGAL_LINKS,
} from "@modules/checkout/components/legal-consent/labels"
import LocalizedClientLink from "@modules/common/components/localized-client-link"
import PhoneInput from "@modules/common/components/phone-input"
import { editable, surfaceRoot } from "@c3studium/valecms/edit"
import { useEditRerender } from "@lib/hooks/use-edit-rerender"
import { fillPlaceholders, itemText } from "@lib/util/site-copy"
import type { CopyBlock } from "@lib/util/site-copy"
import { editableItem } from "@modules/common/components/cms-text"

import {
  REZERVACE_OKNO_DEFAULTS,
  type RezervaceOknoLabel,
} from "../copy"
import {
  czk,
  formatDuration,
  formatPrague,
  peopleLabel,
  priceTiers,
  seatsLabel,
  sharedPriceTiers,
  TIER_LABEL,
  type PriceTier,
} from "../format"
import KurzyCalendar from "./Calendar"

/** Nejvíc osob v jedné rezervaci online — větší skupina se domlouvá napřímo. */
const ONLINE_PARTY_MAX = 30

import { useSiteReducedMotion } from "@lib/context/MotionPreferenceProvider"
import { useTexts } from "@lib/context/texty"
import NavodTip from "@modules/common/components/navod-tip"
/**
 * The reservation modal — „Vybrat termín" opens it over the kurzy page.
 *
 * Mechanics follow the house dialog (ContactDialog): portal to body, focus
 * trap, Esc, backdrop click, scroll lock with `data-lenis-prevent`, focus
 * returned by the opener. Closing mid-flow (Esc included) loses nothing:
 * the typed fields and the chosen term persist in a module-level draft and
 * reopening restores them (see `ModalDraft`). Choreography follows the house stepper
 * (express-checkout Router): a progress rail 01 Termín · 02 Údaje · 03 Platba
 * with done-checks, one direction-aware sliding stage below it, layout-
 * animated height, and `useSiteReducedMotion` degrading every move to a brief
 * crossfade.
 *
 * After submit comes a Souhrn state — not a fourth rail step: for pay-on-site
 * it renders inline (co, kdy, kde, kolik osob, cena, co bude dál); for online
 * payment the modal's job ends at the ComGate redirect and the summary is the
 * existing reservation return page.
 *
 * All money is server-side: the quote endpoint previews, the create recomputes
 * under the row lock. The honeypot, the rate limit and the waitlist rules are
 * the same contracts the inline form had — the pieces moved, not changed.
 */

type Step = "termin" | "udaje" | "platba"

const STEP_ORDER: Step[] = ["termin", "udaje", "platba"]

const STEP_LABEL: Record<Step, string> = {
  termin: "Termín",
  udaje: "Údaje",
  platba: "Platba",
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'

const isValidName = (value: string): boolean => value.trim().length >= 2
const isValidEmail = (value: string): boolean =>
  /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim())
const isValidPhone = (value: string): boolean => value.trim().length >= 6

/**
 * What survives closing the modal mid-flow. Esc (or the backdrop) closes
 * without ceremony — but reopening restores the typed fields and the chosen
 * term from this module-level draft, so an accidental Esc on step 2 costs
 * nothing. Deliberately NOT a confirm dialog: a second „opravdu zavřít?"
 * decision is heavier than making the close simply lose nothing.
 *
 * The draft is cleared once a booking is confirmed (the next visit starts
 * clean) and lives only for the page visit — a reload starts fresh.
 */
type ModalDraft = {
  step: Step
  view: "calendar" | "list"
  selectedDay: string | null
  selectedId: string | null
  name: string
  email: string
  phone: string
  partySize: number
  paymentMethod: "online" | "on_site"
}

let savedDraft: ModalDraft | null = null

/**
 * Errors that mean the seats moved under the customer: the calendar must
 * refresh and the flow returns to step 1 to pick again.
 */
const isCapacityError = (message: string): boolean =>
  /obsazen|zbývá už jen|není možné rezervovat|proběhl/i.test(message)

type Props = {
  open: boolean
  onCloseAction: () => void
  initialTerms: CourseTerm[]
  /**
   * Právní údaje z administrace obchodu (storno podmínky, e-mail) — načte je
   * serverová stránka (`getLegalFacts()`). Bez nich záloha z kódu.
   */
  legalFacts?: LegalFacts
  /**
   * Blok `kurzy.rezervace` — nadpis okna je tatáž věta jako nadpis sekce
   * s termíny (`title` + zvýrazněný `headline`), jedno místo pro obě.
   */
  heading?: CopyBlock
  /** Blok `kurzy.rezervace-okno` — texty okna, viz `../copy.ts`. */
  block?: CopyBlock
  /**
   * Kód země z adresy. Kurzy se rezervují jen v Česku (ateliér v Písku, ceny
   * v Kč) — jinde okno místo rezervace nabídne přepnout obchod na Česko.
   */
  countryCode?: string
}

/** Jediná země, kde jdou kurzy rezervovat. */
export const COURSE_COUNTRY = "cz"
/** Příznak v adrese: po přepnutí země se okno rezervace samo otevře. */
export const OPEN_RESERVATION_PARAM = "rezervace"

const VETY_OKNA: TextId[] = [
  "kurzy.rezervacemodal_2",
  "kurzy.rezervacemodal_3",
  "kurzy.rezervacemodal_4",
  "kurzy.rezervacemodal_5",
  "kurzy.rezervacemodal_6",
  "kurzy.rezervacemodal_7",
  "kurzy.rezervacemodal_8",
  "kurzy.rezervacemodal_9",
  "kurzy.rezervacemodal_10",
  "kurzy.rezervacemodal_11",
  "kurzy.rezervacemodal_12",
  "kurzy.rezervacemodal_13",
]

export default function RezervaceModal({
  open,
  onCloseAction,
  initialTerms,
  legalFacts = FALLBACK_FACTS,
  heading,
  block,
  countryCode = COURSE_COUNTRY,
}: Props) {
  /* Věty z administrace (Právní věci a texty → Texty obchodu). */
  /* Studio zrovna ukazuje větu z okna → otevřít ho, ať ji je vidět na místě. */
  const asked = useTextAsked(VETY_OKNA)
  if (typeof document === "undefined") {
    return null
  }
  return createPortal(
    <AnimatePresence>
      {open || asked ? (
        <RezervaceModalPanel
          initialTerms={initialTerms}
          onClose={onCloseAction}
          legalFacts={legalFacts}
          heading={heading}
          block={block}
          countryCode={countryCode}
        />
      ) : null}
    </AnimatePresence>,
    document.body
  )
}

function RezervaceModalPanel({
  initialTerms,
  onClose,
  legalFacts,
  heading,
  block,
  countryCode,
}: {
  initialTerms: CourseTerm[]
  onClose: () => void
  legalFacts: LegalFacts
  heading?: CopyBlock
  block?: CopyBlock
  countryCode: string
}) {
  /* Věty z administrace (Právní věci a texty → Texty obchodu). */
  const texty = useTexts("kurzy.rezervacemodal_9", "kurzy.rezervacemodal_10")
  const regionLocked = countryCode.toLowerCase() !== COURSE_COUNTRY
  const [switching, setSwitching] = useState(false)
  const [switchError, setSwitchError] = useState<string | null>(null)
  /* Přepnutí obchodu na Česko — tatáž cesta jako přepínač země vpravo nahoře
     (`updateRegion`: košík, cache, přesměrování). Do adresy jde příznak,
     podle kterého stránka Kurzy okno po přepnutí hned znovu otevře. */
  const switchToCzech = async () => {
    if (switching) return
    setSwitching(true)
    setSwitchError(null)
    try {
      await updateRegion(COURSE_COUNTRY, `/kurzy?${OPEN_RESERVATION_PARAM}=1`)
    } catch (error) {
      // `redirect()` ze serverové akce se hlásí výjimkou — to je úspěch.
      if (String((error as { digest?: unknown })?.digest ?? "").startsWith("NEXT_REDIRECT")) return
      setSwitchError("Přepnout se teď nepodařilo. Zkuste to prosím znovu, nebo zvolte Česko vpravo nahoře.")
      setSwitching(false)
    }
  }
  /* Okno se po zapnutí editace samo nepřekreslí, dokud v něm člověk nic
     nevybere — bez tohohle by anotace zůstaly prázdné. Viz hook. */
  useEditRerender()
  /** Text okna z CMS podle popisku, nebo výchozí z `../copy.ts`. */
  const text = (label: RezervaceOknoLabel) =>
    itemText(block, label, REZERVACE_OKNO_DEFAULTS[label])
  const edit = (label: RezervaceOknoLabel, field: "value" | "note" = "value") =>
    editableItem(block, label, field)
  const titleLead = heading?.title?.trim() || "Vyberte si termín."
  const titleAccent = heading?.headline?.trim() || "Místo je vaše."
  const soldOutText = text("termin.obsazeno")
  const reduceMotion = useSiteReducedMotion()
  const panelRef = useRef<HTMLElement>(null)
  const closeRef = useRef<HTMLButtonElement>(null)
  /* Stránka pod oknem stojí a po zavření zůstane, kde byla (lib/hooks/use-scroll-lock). */
  useScrollLock(true)

  /*
   * Vlastní svislý ukazatel posunu panelu.
   *
   * Panel se posouvá celý (`overflow-y: auto`) a systémový posuvník se na
   * dotykových zařízeních ukáže jen během doteku, takže ze stojícího seznamu
   * není poznat, že termíny pokračují níž. Proužek je proto vlastní — týž
   * princip jako vodorovný v liště účtu, jen na svislo.
   *
   * Rozměry jdou v pixelech, ne v procentech: dráha je vysoká jako VIDITELNÁ
   * část panelu, kdežto procenta by se počítala z celé odscrollované výšky.
   */
  const [scrollHint, setScrollHint] = useState({
    visible: false,
    viewH: 0,
    thumbH: 0,
    thumbY: 0,
  })

  const measureScrollHint = useCallback(() => {
    const el = panelRef.current
    if (!el) {
      return
    }

    const skryte = el.scrollHeight - el.clientHeight

    /* Vracíme PŘEDCHOZÍ objekt, ne nový se stejnými čísly: ResizeObserver hlásí
       i změny, ze kterých z měření nic neplyne, a nový objekt by z každé udělal
       další render. */
    if (skryte <= 1) {
      setScrollHint((predchozi) =>
        predchozi.visible
          ? { visible: false, viewH: 0, thumbH: 0, thumbY: 0 }
          : predchozi
      )
      return
    }

    const viewH = el.clientHeight
    /* 40px podlaha, ať jezdec nezmizí v dlouhém seznamu. */
    const thumbH = Math.max(40, (viewH / el.scrollHeight) * viewH)
    const thumbY = (el.scrollTop / skryte) * (viewH - thumbH)

    setScrollHint((predchozi) =>
      predchozi.visible &&
      Math.abs(predchozi.viewH - viewH) < 0.5 &&
      Math.abs(predchozi.thumbH - thumbH) < 0.5 &&
      Math.abs(predchozi.thumbY - thumbY) < 0.5
        ? predchozi
        : { visible: true, viewH, thumbH, thumbY }
    )
  }, [])

  useEffect(() => {
    const el = panelRef.current
    if (!el) {
      return
    }

    measureScrollHint()
    el.addEventListener("scroll", measureScrollHint, { passive: true })

    /* Obsah panelu mění výšku bez změny okna — přepnutí kalendář/seznam,
       rozbalený formulář, doběhnutá písma. Sledujeme panel i jeho obsah. */
    const observer = new ResizeObserver(measureScrollHint)
    observer.observe(el)
    Array.from(el.children).forEach((dite) => observer.observe(dite))

    return () => {
      el.removeEventListener("scroll", measureScrollHint)
      observer.disconnect()
    }
  }, [measureScrollHint])

  /* ---------------------------------------------------------------- data */
  const [terms, setTerms] = useState<CourseTerm[]>(initialTerms)
  useEffect(() => {
    // The page data may be minutes old; the modal opens on fresh occupancy.
    let alive = true
    listCourseTerms().then((fresh) => {
      if (alive && fresh.length) {
        setTerms(fresh)
      }
    })
    return () => {
      alive = false
    }
  }, [])

  /* ---------------------------------------------------------------- steps */
  // The draft a previous close left behind — an accidental Esc mid-form
  // reopens exactly where the customer was. Captured once on mount.
  const [draft] = useState(() => savedDraft)

  const [step, setStep] = useState<Step>(() => {
    // Restore the step only as far as the restored data still carries it:
    // the drafted term must exist (and have seats) in the page's terms, and
    // step 3 needs valid step-2 fields. Anything less falls back gracefully.
    if (!draft) return "termin"
    const term = initialTerms.find((item) => item.id === draft.selectedId)
    if (!term || term.sold_out) return "termin"
    if (draft.step === "termin") return "termin"
    const detailsOk =
      isValidName(draft.name) &&
      isValidEmail(draft.email) &&
      isValidPhone(draft.phone)
    return draft.step === "platba" && detailsOk ? "platba" : "udaje"
  })
  const [direction, setDirection] = useState(1)

  /* Seznam napřed (14. 11. 2026): při pár termínech v měsíci byl v kalendáři
     jediný den s tečkou a člověk ho musel hledat. Kalendář má smysl, až je
     termínů hodně. */
  const [view, setView] = useState<"calendar" | "list">(
    draft?.view ?? (initialTerms.length > 8 ? "calendar" : "list")
  )
  const [selectedDay, setSelectedDay] = useState<string | null>(
    draft?.selectedDay ?? null
  )
  const [selectedId, setSelectedId] = useState<string | null>(
    draft?.selectedId ?? null
  )

  const [name, setName] = useState(draft?.name ?? "")
  const [email, setEmail] = useState(draft?.email ?? "")
  const [phone, setPhone] = useState(draft?.phone ?? "")
  const [partySize, setPartySize] = useState(draft?.partySize ?? 1)
  /*
   * Kolik z nich jsou děti (8. 11. 2026). Druhé počítadlo se ukáže jen
   * u termínu, který dětskou cenu opravdu má — jinak by zákazník vyplňoval
   * údaj, který nic nemění.
   */
  const [children, setChildren] = useState(0)
  const [fieldErrors, setFieldErrors] = useState<{
    name?: string
    email?: string
    phone?: string
  }>({})

  const [paymentMethod, setPaymentMethod] = useState<"online" | "on_site">(
    draft?.paymentMethod ?? "online"
  )
  /* Podmínky rezervace — vždy NEZAŠKRTNUTÉ a záměrně mimo `ModalDraft`:
     souhlas se dává pokaždé znovu, ne obnovou rozepsaného formuláře.
     Souhlas s OP je povinný, fotky nepovinné. Poučení o výjimce z odstoupení
     (§ 1837 písm. j) OZ) zákon chce jen SDĚLIT předem, ne odškrtnout — stojí
     jako věta pod storno podmínkami a s rezervací se zaznamená
     (`exception_ack: true` = poučení bylo v okně nad tlačítkem). */
  const [termsAccepted, setTermsAccepted] = useState(false)
  const [photoConsent, setPhotoConsent] = useState(false)
  const legalReady = termsAccepted
  const [website, setWebsite] = useState("")

  const [quote, setQuote] = useState<CourseQuote | null>(null)
  const [quoteLoading, setQuoteLoading] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [stepError, setStepError] = useState<{ step: Step; message: string } | null>(
    null
  )
  const [confirmed, setConfirmed] = useState<{
    term: CourseTerm
    partySize: number
    total: number
    reservationId: string | null
    token: string | null
  } | null>(null)

  /* The waitlist mini-form a full term opens instead of the booking. */
  const [wlName, setWlName] = useState("")
  const [wlEmail, setWlEmail] = useState("")
  const [wlPhone, setWlPhone] = useState("")
  const [wlNote, setWlNote] = useState("")
  const [wlPartySize, setWlPartySize] = useState(1)
  const [wlWebsite, setWlWebsite] = useState("")
  const [wlSubmitting, setWlSubmitting] = useState(false)
  const [wlError, setWlError] = useState<string | null>(null)
  const [wlDone, setWlDone] = useState<{ email: string; partySize: number } | null>(
    null
  )

  const selected = useMemo(
    () => terms.find((term) => term.id === selectedId) ?? null,
    [terms, selectedId]
  )
  const maxParty = selected ? Math.max(1, Math.min(selected.seats_left, ONLINE_PARTY_MAX)) : ONLINE_PARTY_MAX
  /* Proč nejde přidat další osobu — zákazník to jinak nepozná (stepper jen zešedne). */
  const partyLimitText =
    selected && partySize >= maxParty
      ? selected.seats_left <= ONLINE_PARTY_MAX
        ? fillPlaceholders(text("pocet.limit"), { osoby: peopleLabel(selected.seats_left) })
        : fillPlaceholders(text("pocet.strop"), { max: String(ONLINE_PARTY_MAX) })
      : null
  const occupancyText = selected
    ? fillPlaceholders(text("kurz.obsazenost"), {
        obsazeno: String(Math.max(0, selected.seats_taken)),
        kapacita: String(selected.capacity),
        volno: selected.sold_out ? soldOutText : seatsLabel(selected.seats_left),
      })
    : null

  const validName = isValidName(name)
  const validEmail = isValidEmail(email)
  const validPhone = isValidPhone(phone)
  const detailsValid = validName && validEmail && validPhone

  const termDone = !!selected && !selected.sold_out
  const canReachUdaje = termDone
  const canReachPlatba = termDone && detailsValid

  /* Closing mid-flow keeps the work: the latest state is snapshotted every
     render and written to the module draft on unmount. A confirmed booking
     clears it, so the next opening starts clean. */
  const draftRef = useRef<ModalDraft | null>(null)
  draftRef.current = confirmed
    ? null
    : {
        step,
        view,
        selectedDay,
        selectedId,
        name,
        email,
        phone,
        partySize,
        paymentMethod,
      }
  useEffect(
    () => () => {
      savedDraft = draftRef.current
    },
    []
  )

  /* If the freshly fetched terms no longer carry the chosen one (cancelled,
     just filled up, or a stale draft), steps 2 and 3 have nothing to stand
     on — return to step 1 instead of showing an empty stage. */
  useEffect(() => {
    if (step !== "termin" && (!selected || selected.sold_out)) {
      setDirection(-1)
      setStep("termin")
    }
  }, [step, selected])

  /* Back from ComGate via bfcache: the page resumes exactly as it was left —
     mid-submit. Unfreeze the button so „Rezervace zavazující k platbě" works again. */
  useEffect(() => {
    const handlePageShow = (event: PageTransitionEvent) => {
      if (event.persisted) {
        setSubmitting(false)
      }
    }
    window.addEventListener("pageshow", handlePageShow)
    return () => window.removeEventListener("pageshow", handlePageShow)
  }, [])

  /* --------------------------------------------------- dialog mechanics */
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose()
        return
      }
      if (event.key !== "Tab" || !panelRef.current) {
        return
      }
      const focusable = Array.from(
        panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE)
      ).filter(
        (element) =>
          // Visible, and actually in the Tab order: the calendar's roving
          // tabindex parks every day but one at -1, and the honeypot hides
          // behind aria-hidden — neither may become the trap's first/last.
          element.offsetParent !== null &&
          !element.matches('[tabindex="-1"], [aria-hidden="true"]')
      )
      if (!focusable.length) {
        return
      }
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      const active = document.activeElement
      if (
        event.shiftKey &&
        (active === first || !panelRef.current.contains(active))
      ) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && active === last) {
        event.preventDefault()
        first.focus()
      }
    }

    const focusTimer = window.setTimeout(() => closeRef.current?.focus({ preventScroll: true }), 180)
    window.addEventListener("keydown", handleKeyDown)
    return () => {
      window.clearTimeout(focusTimer)
      window.removeEventListener("keydown", handleKeyDown)
    }
  }, [onClose])

  /* ------------------------------------------------------------- pricing */
  const quoteRequest = useRef(0)
  useEffect(() => {
    if (!selected || selected.sold_out) {
      setQuote(null)
      return
    }
    const requestId = ++quoteRequest.current
    setQuoteLoading(true)
    const timeout = window.setTimeout(async () => {
      const result = await quoteCourseTerm(selected.id, partySize, children)
      if (quoteRequest.current === requestId) {
        setQuote(result)
        setQuoteLoading(false)
      }
    }, 250)
    return () => window.clearTimeout(timeout)
  }, [selected, partySize, children])

  /* ---------------------------------------------------------- movement */
  const go = (next: Step) => {
    if (next === "udaje" && !canReachUdaje) return
    if (next === "platba" && !canReachPlatba) return
    setDirection(
      STEP_ORDER.indexOf(next) >= STEP_ORDER.indexOf(step) ? 1 : -1
    )
    setStep(next)
  }

  const selectDay = (key: string) => {
    setSelectedDay(key)
    setStepError(null)
    const dayTerms = terms.filter((term) => pragueDayKey(term.starts_at) === key)
    // One term that day: choosing the day is choosing the term.
    if (dayTerms.length === 1) {
      selectTerm(dayTerms[0])
    } else {
      setSelectedId(null)
    }
  }

  const selectTerm = (term: CourseTerm) => {
    setSelectedId(term.id)
    setSelectedDay(pragueDayKey(term.starts_at))
    setStepError(null)
    setWlError(null)
    setWlDone(null)
    if (!term.sold_out) {
      setPartySize((current) =>
        Math.max(1, Math.min(current, Math.min(term.seats_left, ONLINE_PARTY_MAX)))
      )
    }
  }

  const continueToUdaje = () => {
    if (!termDone) {
      setStepError({
        step: "termin",
        message: texty["kurzy.rezervacemodal_9"],
      })
      return
    }
    go("udaje")
  }

  const continueToPlatba = () => {
    const errors: typeof fieldErrors = {}
    if (!validName) errors.name = "Vyplňte prosím jméno."
    if (!validEmail) errors.email = "Zkontrolujte prosím e-mailovou adresu."
    if (!validPhone) errors.phone = "Zkontrolujte prosím telefonní číslo."
    setFieldErrors(errors)
    if (Object.keys(errors).length) {
      setStepError({
        step: "udaje",
        message: "Zkontrolujte prosím označená pole.",
      })
      return
    }
    setStepError(null)
    go("platba")
  }

  /* ------------------------------------------------------------- submit */
  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!selected || submitting || !detailsValid) return
    if (!legalReady) {
      setStepError({
        step: "platba",
        message:
          texty["kurzy.rezervacemodal_10"],
      })
      return
    }

    setStepError(null)
    setSubmitting(true)
    const result = await createCourseReservation({
      term_id: selected.id,
      name: name.trim(),
      email: email.trim(),
      phone: phone.trim(),
      party_size: partySize,
      children,
      payment_method: paymentMethod,
      website,
      terms_accepted: termsAccepted,
      exception_ack: true,
      photo_consent: photoConsent,
      client_accepted_at: new Date().toISOString(),
    })

    if (!result.ok) {
      if (isCapacityError(result.message)) {
        // The seats moved under us — back to a refreshed step 1.
        const fresh = await listCourseTerms()
        if (fresh.length) {
          setTerms(fresh)
        }
        setSelectedId(null)
        setDirection(-1)
        setStep("termin")
        setStepError({ step: "termin", message: result.message })
      } else {
        setStepError({ step: "platba", message: result.message })
      }
      setSubmitting(false)
      return
    }

    if (result.payment_url) {
      // Straight to ComGate; the return URL lands on the reservation page
      // with the outcome — the modal's job ends here.
      window.location.href = result.payment_url
      return
    }

    setConfirmed({
      term: selected,
      partySize,
      total: quote?.total ?? 0,
      reservationId: result.reservation_id ?? null,
      token: result.token ?? null,
    })
    setSubmitting(false)
  }

  const submitWaitlist = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!selected || wlSubmitting) return

    setWlError(null)
    if (wlName.trim().length < 2) {
      setWlError("Vyplňte prosím jméno.")
      return
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(wlEmail.trim())) {
      setWlError("Zkontrolujte prosím e-mailovou adresu.")
      return
    }
    if (wlPhone.replace(/\D/g, "").length < 6) {
      setWlError("Vyplňte prosím telefon — u žádosti o místo se vám můžeme ozvat i telefonicky.")
      return
    }

    setWlSubmitting(true)
    const result = await joinCourseWaitlist({
      term_id: selected.id,
      name: wlName.trim(),
      email: wlEmail.trim(),
      phone: wlPhone.trim(),
      note: wlNote.trim() || undefined,
      party_size: wlPartySize,
      website: wlWebsite,
    })
    setWlSubmitting(false)

    if (!result.ok) {
      setWlError(result.message)
      return
    }
    setWlDone({ email: wlEmail.trim(), partySize: wlPartySize })
  }

  /* ------------------------------------------------------------ render */
  const dayTerms = selectedDay
    ? terms.filter((term) => pragueDayKey(term.starts_at) === selectedDay)
    : []

  const steps: { id: Step; done: boolean; reachable: boolean; summary?: string }[] =
    [
      {
        id: "termin",
        done: termDone,
        reachable: true,
        summary: selected ? formatPrague(selected.starts_at) : undefined,
      },
      {
        id: "udaje",
        done: detailsValid,
        reachable: canReachUdaje,
        summary: detailsValid
          ? `${name.trim()} · ${peopleLabel(partySize)}`
          : undefined,
      },
      { id: "platba", done: false, reachable: canReachPlatba },
    ]

  return (
    <motion.div
      className="kurzyModal"
      data-lenis-prevent
      /* Ve Studiu (povrch „rezervace-okno") se výběr uzavře do okna. Mimo Studio `{}`. */
      {...surfaceRoot("rezervace-okno")}
      variants={reduceMotion ? reducedOverlayVariants : overlayVariants}
      initial="hidden"
      animate="visible"
      exit="exit"
    >
      <motion.button
        type="button"
        className="kurzyModal__backdrop"
        aria-label="Zavřít rezervaci"
        onClick={onClose}
        variants={backdropVariants}
        initial="hidden"
        animate="visible"
        exit="exit"
      />

      <motion.section
        ref={panelRef}
        className="kurzyModal__panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="kurzy-modal-title"
        variants={reduceMotion ? reducedPanelInVariants : panelInVariants}
        initial="hidden"
        animate="visible"
        exit="exit"
      >
        {/* Sticky s nulovou výškou: leží uvnitř posouvaného panelu, ale drží se
            jeho viditelného horního okraje a nezabírá v toku ani řádek. */}
        <div
          className="kurzyModal__scrollRail"
          aria-hidden="true"
          data-visible={scrollHint.visible ? "true" : "false"}
        >
          <div
            className="kurzyModal__scrollTrack"
            style={{ height: `${scrollHint.viewH}px` }}
          >
            <i
              style={{
                height: `${scrollHint.thumbH}px`,
                transform: `translateY(${scrollHint.thumbY}px)`,
              }}
            />
          </div>
        </div>

        <header className="kurzyModal__head">
          <div>
            <span className="kurzyModal__eyebrow" {...edit("oboci")}>
              {text("oboci")}
            </span>
            {/* Nadpis z bloku `kurzy.rezervace` — týž jako nad termíny na
                stránce. Začátek v holém spanu jen kvůli anotaci: `editable`
                píše celé pole a zvýrazněný konec je pole jiné. */}
            <h2 id="kurzy-modal-title">
              <span {...editable(heading, "title")}>{titleLead}</span>
              <em {...editable(heading, "headline")}>{titleAccent}</em>{" "}
              <NavodTip tema="obchod.kurz" />
            </h2>
          </div>
          <button
            ref={closeRef}
            type="button"
            className="kurzyModal__close"
            onClick={onClose}
          >
            <span className="kurzyModal__closeText">Zavřít</span>{" "}
            <i aria-hidden="true">×</i>
          </button>
        </header>

        {regionLocked ? (
          <div className="kurzyModal__regionLock" role="status">
            <EditableText as="p" id="kurzy.rezervacemodal_2" />
            {switchError ? (
              <p className="kurzyModal__error" role="alert">
                {switchError}
              </p>
            ) : null}
            <button type="button" className="kurzyModal__primary" onClick={switchToCzech} disabled={switching}>
              {switching ? "Přepínám na Česko…" : "Přepnout na Česko (Kč)"}
              <i aria-hidden="true">→</i>
            </button>
          </div>
        ) : confirmed ? (
          <motion.div
            className="kurzyModal__summary"
            initial={reduceMotion ? false : { opacity: 0, y: SUMMARY_RISE }}
            animate={{ opacity: 1, y: "0vh" }}
            role="status"
          >
            <span className="kurzyModal__summaryEyebrow" {...edit("souhrn.oboci")}>
              {text("souhrn.oboci")}
            </span>
            <h3>
              <span {...edit("souhrn.nadpis")}>{text("souhrn.nadpis")}</span>
              <em {...edit("souhrn.nadpis", "note")}>
                {itemText(
                  block,
                  "souhrn.nadpis",
                  REZERVACE_OKNO_DEFAULTS["souhrn.nadpis#note"],
                  "note"
                )}
              </em>
            </h3>
            <dl>
              <div>
                <dt>Kurz</dt>
                <dd>{confirmed.term.title}</dd>
              </div>
              <div>
                <dt>Kdy</dt>
                <dd>{formatPrague(confirmed.term.starts_at)}</dd>
              </div>
              <div>
                <dt>Kde</dt>
                <dd>{confirmed.term.location}</dd>
              </div>
              <div>
                <dt>Osob</dt>
                <dd>{confirmed.partySize}</dd>
              </div>
              {confirmed.total > 0 ? (
                <div>
                  <dt>Na místě zaplatíte</dt>
                  <dd>{czk(confirmed.total)}</dd>
                </div>
              ) : null}
            </dl>
            {/* Věta se zástupcem `{email}` — v místě se needituje (editor by
                uložil adresu místo zástupce), mění se ve formuláři bloku. */}
            <p>{fillPlaceholders(text("souhrn.text"), { email: email.trim() })}</p>
            {confirmed.reservationId && confirmed.token ? (
              <LocalizedClientLink
                href={`/kurzy/rezervace/${confirmed.reservationId}?token=${confirmed.token}`}
                className="kurzyModal__summaryLink"
              >
                Zobrazit stav rezervace ↗︎
              </LocalizedClientLink>
            ) : null}
            <button
              type="button"
              className="kurzyModal__primary"
              onClick={onClose}
            >
              Zavřít
            </button>
          </motion.div>
        ) : (
          <>
            {selected ? (
              <div className="kurzyModal__course" aria-live="polite">
                <strong>{selected.title}</strong>
                <span>
                  {formatPrague(selected.starts_at)}
                  {selected.location ? ` · ${selected.location}` : ""}
                </span>
                <span className="kurzyModal__courseSeats" {...edit("kurz.obsazenost")}>
                  {occupancyText}
                </span>
              </div>
            ) : null}

            <nav className="kurzyModal__progress" aria-label="Postup rezervace">
              {steps.map((item, index) => (
                <button
                  type="button"
                  key={item.id}
                  className="kurzyModal__progressStep"
                  data-active={step === item.id}
                  data-done={item.done}
                  disabled={!item.reachable}
                  aria-current={step === item.id ? "step" : undefined}
                  onClick={() => go(item.id)}
                >
                  <span className="kurzyModal__progressLabel">
                    {String(index + 1).padStart(2, "0")} {STEP_LABEL[item.id]}
                    {item.done ? (
                      <i className="kurzyModal__progressDone" aria-hidden="true">
                        ✓
                      </i>
                    ) : null}
                  </span>
                  {item.summary && step !== item.id ? (
                    <span className="kurzyModal__progressSummary">
                      {item.summary}
                    </span>
                  ) : null}
                  {/*
                    Podtržení aktivního kroku bez `layoutId` (16. 11. 2026).
                    Sdílená layout animace si na iPhonu změřila podtržení
                    během otevírání okna (panel ještě jel a škáloval) a
                    zůstalo roztažené přes celou výšku — tmavý pruh přes
                    levou část rezervace. Obyčejná čára jen přeskočí.
                  */}
                  {step === item.id ? (
                    <span
                      className="kurzyModal__progressIndicator"
                      aria-hidden="true"
                    />
                  ) : null}
                </button>
              ))}
            </nav>

            <motion.div
              className="kurzyModal__stage"
              layout
              transition={reduceMotion ? instantLayoutTransition : stageTransition}
            >
              <AnimatePresence mode="popLayout" initial={false} custom={direction}>
                <motion.section
                  key={step}
                  className="kurzyModal__stepPanel"
                  custom={direction}
                  variants={reduceMotion ? reducedPanelVariants : panelVariants}
                  initial="enter"
                  animate="center"
                  exit="exit"
                  aria-label={STEP_LABEL[step]}
                >
                  {step === "termin" && (
                    <div className="kurzyModal__step">
                      {stepError?.step === "termin" ? (
                        <p className="kurzyModal__error" role="alert">
                          {stepError.message}
                        </p>
                      ) : null}

                      {terms.length === 0 ? (
                        <p className="kurzyModal__hint" {...edit("prazdne")}>
                          {text("prazdne")}
                        </p>
                      ) : (
                        <>
                          {/* Ceny dřív stály až na kartě termínu, tedy za
                              kliknutím na den. „Kolik to stojí" je přitom
                              otázka, která přijde první. */}
                          {(() => {
                            const spolecne = sharedPriceTiers(terms)
                            return spolecne ? (
                              <PriceLadder
                                tiers={spolecne}
                                note={<EditableText id="kurzy.rezervacemodal_11" />}
                              />
                            ) : (
                              <p className="kurzyModal__hint">
                                <EditableText id="kurzy.rezervacemodal_3" /></p>
                            )
                          })()}

                          <div
                            className="kurzyModal__viewSwitch"
                            role="group"
                            aria-label="Zobrazení termínů"
                          >
                            <button
                              type="button"
                              aria-pressed={view === "list"}
                              onClick={() => setView("list")}
                            >
                              Seznam termínů
                            </button>
                            <button
                              type="button"
                              aria-pressed={view === "calendar"}
                              onClick={() => setView("calendar")}
                            >
                              Kalendář
                            </button>
                          </div>

                          {view === "calendar" ? (
                            <>
                              <KurzyCalendar
                                terms={terms}
                                selectedDay={selectedDay}
                                onSelectDay={selectDay}
                              />
                              {selectedDay ? (
                                <div
                                  className="kurzyModal__dayTerms"
                                  role="group"
                                  aria-label="Termíny vybraného dne"
                                >
                                  {dayTerms.map((term) => (
                                    <TermCard
                                      key={term.id}
                                      term={term}
                                      active={term.id === selectedId}
                                      onSelect={() => selectTerm(term)}
                                      soldOutText={soldOutText}
                                    />
                                  ))}
                                </div>
                              ) : (
                                <p
                                  className="kurzyModal__hint"
                                  {...edit("kalendar.napoveda")}
                                >
                                  {text("kalendar.napoveda")}
                                </p>
                              )}
                            </>
                          ) : (
                            <div
                              className="kurzyModal__termList"
                              role="group"
                              aria-label="Nejbližší termíny"
                            >
                              {terms.map((term) => (
                                <TermCard
                                  key={term.id}
                                  term={term}
                                  active={term.id === selectedId}
                                  onSelect={() => selectTerm(term)}
                                  soldOutText={soldOutText}
                                />
                              ))}
                            </div>
                          )}

                          {selected?.sold_out ? (
                            <div className="kurzyModal__waitlist">
                              {wlDone ? (
                                <div
                                  className="kurzyModal__waitlistDone"
                                  role="status"
                                >
                                  <strong {...edit("zadost.hotovo.nadpis")}>
                                    {text("zadost.hotovo.nadpis")}
                                  </strong>
                                  {/* Zástupci → jen ve formuláři. */}
                                  <p>
                                    {fillPlaceholders(text("zadost.hotovo.text"), {
                                      osoby: peopleLabel(wlDone.partySize),
                                      email: wlDone.email,
                                    })}
                                  </p>
                                </div>
                              ) : (
                                <form onSubmit={submitWaitlist} noValidate>
                                  <p
                                    className="kurzyModal__waitlistIntro"
                                    {...edit("zadost.uvod")}
                                  >
                                    {text("zadost.uvod")}
                                  </p>
                                  <div className="kurzyModal__fields">
                                    <label>
                                      <span>Jméno a příjmení</span>
                                      <input
                                        type="text"
                                        name="wl-name"
                                        autoComplete="name"
                                        value={wlName}
                                        onChange={(event) =>
                                          setWlName(event.target.value)
                                        }
                                        required
                                      />
                                    </label>
                                    <label>
                                      <span>E-mail</span>
                                      <input
                                        type="email"
                                        name="wl-email"
                                        autoComplete="email"
                                        value={wlEmail}
                                        onChange={(event) =>
                                          setWlEmail(event.target.value)
                                        }
                                        required
                                      />
                                    </label>
                                    <label>
                                      <span>Telefon</span>
                                      <PhoneInput
                                        name="wl-phone"
                                        value={wlPhone}
                                        onChange={(event) => setWlPhone(event.target.value)}
                                        required
                                      />
                                    </label>
                                    <div className="kurzyModal__count">
                                      <span id="kurzy-wl-count">Počet osob</span>
                                      <div>
                                        <button
                                          type="button"
                                          aria-label="Méně osob"
                                          disabled={wlPartySize <= 1}
                                          onClick={() =>
                                            setWlPartySize((value) =>
                                              Math.max(1, value - 1)
                                            )
                                          }
                                        >
                                          −
                                        </button>
                                        <output aria-labelledby="kurzy-wl-count">
                                          {wlPartySize}
                                        </output>
                                        <button
                                          type="button"
                                          aria-label="Více osob"
                                          disabled={wlPartySize >= 30}
                                          onClick={() =>
                                            setWlPartySize((value) =>
                                              Math.min(30, value + 1)
                                            )
                                          }
                                        >
                                          +
                                        </button>
                                      </div>
                                    </div>
                                  </div>

                                  <label className="kurzyModal__wlNote">
                                    <span>Vzkaz (nepovinné)</span>
                                    <textarea
                                      name="wl-note"
                                      rows={3}
                                      maxLength={1000}
                                      placeholder="Třeba: jsme rodina s dětmi 8 a 10 let, termín se nám jinak nehodí."
                                      value={wlNote}
                                      onChange={(event) => setWlNote(event.target.value)}
                                    />
                                  </label>

                                  {/* Honeypot — humans never see it. */}
                                  <input
                                    type="text"
                                    name="website"
                                    className="kurzyModal__website"
                                    tabIndex={-1}
                                    autoComplete="off"
                                    aria-hidden="true"
                                    value={wlWebsite}
                                    onChange={(event) =>
                                      setWlWebsite(event.target.value)
                                    }
                                  />

                                  <EditableText
                                    as="p"
                                    id="kurzy.rezervacemodal_4"
                                    className="kurzyModal__consent"
                                  />

                                  {wlError ? (
                                    <p className="kurzyModal__error" role="alert">
                                      {wlError}
                                    </p>
                                  ) : null}

                                  <button
                                    type="submit"
                                    className="kurzyModal__primary"
                                    disabled={wlSubmitting}
                                  >
                                    {/* Bez anotace v místě — tlačítko nese i šipku. */}
                                    {wlSubmitting ? "Odesílám…" : text("zadost.tlacitko")}
                                    <i aria-hidden="true">↗︎</i>
                                  </button>
                                </form>
                              )}
                            </div>
                          ) : (
                            /* Lišta stojí u dolní hrany panelu od začátku, ne až po
                               výběru: kdo přijde na seznam termínů, má rovnou vidět,
                               že se z něj někam pokračuje. Do výběru drží místo
                               a říká, co se po člověku chce; tlačítko je do té doby
                               vypnuté (`kurzyModal__primary:disabled`). */
                            <div className="kurzyModal__stepActions kurzyModal__stepActions--floating">
                              <p className="kurzyModal__chosenBar">
                                <span className="kurzyModal__chosenBarEyebrow">
                                  {termDone && selected
                                    ? "Zvolený termín"
                                    : "Termín"}
                                </span>
                                <strong>
                                  {termDone && selected
                                    ? selected.title
                                    : "Zatím nevybráno"}
                                </strong>
                                <span className="kurzyModal__chosenBarMeta">
                                  {termDone && selected
                                    ? formatPrague(selected.starts_at)
                                    : <EditableText id="kurzy.rezervacemodal_12" />}
                                </span>
                              </p>
                              <button
                                type="button"
                                className="kurzyModal__primary"
                                onClick={continueToUdaje}
                                disabled={!termDone}
                              >
                                Pokračovat na údaje <i aria-hidden="true">→</i>
                              </button>
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  )}

                  {step === "udaje" && selected && (
                    <div className="kurzyModal__step">
                      <button
                        type="button"
                        className="kurzyModal__back"
                        onClick={() => go("termin")}
                      >
                        ← Zpět na termín
                      </button>

                      <div className="kurzyModal__fields">
                        <label>
                          <span>Jméno a příjmení</span>
                          <input
                            type="text"
                            name="name"
                            autoComplete="name"
                            value={name}
                            aria-invalid={fieldErrors.name ? true : undefined}
                            aria-describedby={
                              fieldErrors.name ? "kurzy-err-name" : undefined
                            }
                            onChange={(event) => setName(event.target.value)}
                            required
                          />
                          {fieldErrors.name ? (
                            <em
                              className="kurzyModal__fieldError"
                              id="kurzy-err-name"
                            >
                              {fieldErrors.name}
                            </em>
                          ) : null}
                        </label>
                        <label>
                          <span>E-mail</span>
                          <input
                            type="email"
                            name="email"
                            autoComplete="email"
                            value={email}
                            aria-invalid={fieldErrors.email ? true : undefined}
                            aria-describedby={
                              fieldErrors.email ? "kurzy-err-email" : undefined
                            }
                            onChange={(event) => setEmail(event.target.value)}
                            required
                          />
                          {fieldErrors.email ? (
                            <em
                              className="kurzyModal__fieldError"
                              id="kurzy-err-email"
                            >
                              {fieldErrors.email}
                            </em>
                          ) : null}
                        </label>
                        <label>
                          <span>Telefon</span>
                          <PhoneInput
                            name="phone"
                            value={phone}
                            aria-invalid={fieldErrors.phone ? true : undefined}
                            aria-describedby={
                              fieldErrors.phone ? "kurzy-err-phone" : undefined
                            }
                            onChange={(event) => setPhone(event.target.value)}
                            required
                          />
                          {fieldErrors.phone ? (
                            <em
                              className="kurzyModal__fieldError"
                              id="kurzy-err-phone"
                            >
                              {fieldErrors.phone}
                            </em>
                          ) : null}
                        </label>
                        <div className="kurzyModal__count">
                          <span id="kurzy-count">Počet osob</span>
                          <div>
                            <button
                              type="button"
                              aria-label="Méně osob"
                              disabled={partySize <= 1}
                              onClick={() => {
                                /* S ubývajícím počtem osob ubývají i děti —
                                   jinak by počítadlo ukazovalo jedno číslo
                                   a v paměti drželo jiné. */
                                setPartySize((value) => {
                                  const dalsi = Math.max(1, value - 1)
                                  setChildren((deti) => Math.min(deti, dalsi))
                                  return dalsi
                                })
                              }}
                            >
                              −
                            </button>
                            <output aria-labelledby="kurzy-count">
                              {partySize}
                            </output>
                            <button
                              type="button"
                              aria-label="Více osob"
                              disabled={partySize >= maxParty}
                              onClick={() =>
                                setPartySize((value) =>
                                  Math.min(maxParty, value + 1)
                                )
                              }
                            >
                              +
                            </button>
                          </div>
                          {partyLimitText ? (
                            <p
                              className="kurzyModal__countHint"
                              aria-live="polite"
                              {...edit(selected.seats_left <= ONLINE_PARTY_MAX ? "pocet.limit" : "pocet.strop")}
                            >
                              {partyLimitText}
                            </p>
                          ) : null}
                        </div>

                        {/*
                          Z kolika z nich jsou děti. Jen u termínu s dětskou
                          cenou — jinde by to bylo pole, které nic nemění.
                          Strop je počet osob: víc dětí než lidí nedává smysl
                          a server by to stejně ořízl.
                        */}
                        {selected.price_child != null ? (
                          <div className="kurzyModal__count">
                            <span id="kurzy-children">
                              Z toho dětí do {selected.child_max_age ?? 15} let
                            </span>
                            <div>
                              <button
                                type="button"
                                aria-label="Méně dětí"
                                disabled={children <= 0}
                                onClick={() =>
                                  setChildren((value) => Math.max(0, value - 1))
                                }
                              >
                                −
                              </button>
                              <output aria-labelledby="kurzy-children">
                                {Math.min(children, partySize)}
                              </output>
                              <button
                                type="button"
                                aria-label="Více dětí"
                                disabled={children >= partySize}
                                onClick={() =>
                                  setChildren((value) =>
                                    Math.min(partySize, value + 1)
                                  )
                                }
                              >
                                +
                              </button>
                            </div>
                            <p className="kurzyModal__countHint">
                              Dítě platí {selected.price_child} Kč místo{" "}
                              {selected.price_single} Kč.
                            </p>
                          </div>
                        ) : null}
                      </div>

                      {/* Týž žebříček jako na kroku 1, teď ale se zvýrazněnou
                          hladinou — u stepperu je vidět, co udělá další
                          člověk s cenou za osobu. */}
                      <PriceLadder tiers={priceTiers(selected)} />

                      <div className="kurzyModal__price" aria-live="polite">
                        <span>Cena celkem</span>
                        <strong>
                          {quoteLoading || !quote ? "Počítáme…" : czk(quote.total)}
                        </strong>
                        {quote && !quoteLoading ? (
                          <em>
                            {/* S dětmi neplatí jedna „cena za osobu" — rozpad
                                dospělí × cena + děti × cena jako v souhrnu. */}
                            {quote.children && quote.child_per_person !== undefined
                              ? [
                                  partySize - quote.children > 0
                                    ? `${partySize - quote.children} × ${czk(quote.per_person)}`
                                    : null,
                                  `${quote.children} × ${czk(quote.child_per_person)} (dítě)`,
                                ]
                                  .filter(Boolean)
                                  .join(" + ")
                              : `${TIER_LABEL[quote.tier]} · ${czk(quote.per_person)}/os.`}
                          </em>
                        ) : null}
                      </div>

                      {stepError?.step === "udaje" ? (
                        <p className="kurzyModal__error" role="alert">
                          {stepError.message}
                        </p>
                      ) : null}

                      <div className="kurzyModal__stepActions">
                        <button
                          type="button"
                          className="kurzyModal__primary"
                          onClick={continueToPlatba}
                        >
                          Pokračovat na platbu <i aria-hidden="true">→</i>
                        </button>
                      </div>
                    </div>
                  )}

                  {step === "platba" && selected && (
                    <form className="kurzyModal__step" onSubmit={submit} noValidate>
                      <button
                        type="button"
                        className="kurzyModal__back"
                        onClick={() => go("udaje")}
                      >
                        ← Zpět na údaje
                      </button>

                      <div className="kurzyModal__recap">
                        <p className="kurzyModal__chosen">
                          {selected.title} · {formatPrague(selected.starts_at)}
                          <br />
                          {selected.location}
                          {selected.duration_minutes
                            ? ` · ${formatDuration(selected.duration_minutes)}`
                            : ""}
                        </p>
                        <div className="kurzyModal__price" aria-live="polite">
                          <span>Cena celkem</span>
                          <strong>
                            {quoteLoading || !quote
                              ? "Počítáme…"
                              : czk(quote.total)}
                          </strong>
                          {quote && !quoteLoading ? (
                            <em>
                              {quote.children && quote.child_per_person !== undefined
                                ? `${partySize - quote.children} × ${czk(quote.per_person)} + ${quote.children} × ${czk(quote.child_per_person)}`
                                : `${partySize} × ${czk(quote.per_person)}`}{" "}
                              = {czk(quote.total)} · {TIER_LABEL[quote.tier]}
                            </em>
                          ) : null}
                        </div>
                      </div>

                      <fieldset className="kurzyModal__payment">
                        <legend>Platba</legend>
                        <label
                          className={paymentMethod === "online" ? "is-active" : ""}
                        >
                          <input
                            type="radio"
                            name="payment_method"
                            value="online"
                            checked={paymentMethod === "online"}
                            onChange={() => setPaymentMethod("online")}
                          />
                          <span>
                            <strong>Zaplatit předem kartou</strong>
                            <EditableText as="small" id="kurzy.rezervacemodal_5" />
                          </span>
                        </label>
                        <label
                          className={paymentMethod === "on_site" ? "is-active" : ""}
                        >
                          <input
                            type="radio"
                            name="payment_method"
                            value="on_site"
                            checked={paymentMethod === "on_site"}
                            onChange={() => setPaymentMethod("on_site")}
                          />
                          <span>
                            <strong>Zaplatím na místě</strong>
                            <EditableText as="small" id="kurzy.rezervacemodal_6" />
                          </span>
                        </label>
                      </fieldset>

                      {/* Podmínky PŘED rezervací: kurz je služba v pevném
                          termínu, takže 14denní odstoupení neplatí — ale jen
                          když o tom zákazník ví předem (§ 1837 písm. j),
                          § 1820 OZ). Storno podmínky jsou právní údaj
                          z administrace obchodu (`course.cancellation`). */}
                      <fieldset className="kurzyModal__legal">
                        <legend>Podmínky rezervace</legend>
                        <p className="kurzyModal__storno" data-testid="course-storno">
                          <strong>Storno podmínky:</strong>{" "}
                          {renderInline("{{course.cancellation}}", { facts: legalFacts })}
                        </p>
                        <EditableText
                          as="p"
                          id="kurzy.rezervacemodal_7"
                          className="kurzyModal__storno"
                          data-testid="course-exception-notice"
                        />
                        <label className="kurzyModal__check">
                          <input
                            type="checkbox"
                            checked={termsAccepted}
                            onChange={(event) => {
                              setTermsAccepted(event.target.checked)
                              setStepError(null)
                            }}
                            data-testid="course-terms-checkbox"
                          />
                          <span>
                            Souhlasím s{" "}
                            <LocalizedClientLink
                              href={LEGAL_LINKS.termsCourses}
                              target="_blank"
                              rel="noopener"
                            >
                              obchodními podmínkami
                            </LocalizedClientLink>
                            .
                          </span>
                        </label>
                        <label className="kurzyModal__check">
                          <input
                            type="checkbox"
                            checked={photoConsent}
                            onChange={(event) => setPhotoConsent(event.target.checked)}
                            data-testid="course-photo-checkbox"
                          />
                          <span>
                            <EditableText id="kurzy.rezervacemodal_8" /><small>
                              Nepovinné. Souhlas můžete kdykoli odvolat e-mailem
                              na {renderInline("{{seller.email}}", { facts: legalFacts })}.
                            </small>
                          </span>
                        </label>
                        <p className="kurzyModal__consent">
                          Údaje z rezervace zpracujeme kvůli jejímu vyřízení —
                          podrobnosti v{" "}
                          <LocalizedClientLink
                            href={LEGAL_LINKS.privacy}
                            target="_blank"
                            rel="noopener"
                          >
                            zásadách ochrany osobních údajů
                          </LocalizedClientLink>
                          .
                        </p>
                      </fieldset>

                      {/* Honeypot — humans never see it. */}
                      <input
                        type="text"
                        name="website"
                        className="kurzyModal__website"
                        tabIndex={-1}
                        autoComplete="off"
                        aria-hidden="true"
                        value={website}
                        onChange={(event) => setWebsite(event.target.value)}
                      />

                      {stepError?.step === "platba" ? (
                        <p className="kurzyModal__error" role="alert">
                          {stepError.message}
                        </p>
                      ) : null}

                      <div className="kurzyModal__stepActions">
                        {/* Zákonný název tlačítka (§ 1826a odst. 2 OZ) — jak
                            a kolik se platí, říká věta pod ním. */}
                        <button
                          type="submit"
                          className="kurzyModal__primary"
                          disabled={submitting || !legalReady}
                          data-testid="course-submit-button"
                        >
                          {submitting ? "Odesílám…" : COURSE_BUTTON_LABEL}
                          <i aria-hidden="true">↗︎</i>
                        </button>
                      </div>
                      <p className="kurzyModal__payNote" aria-live="polite">
                        {!legalReady
                          ? <EditableText id="kurzy.rezervacemodal_13" />
                          : !quote || quoteLoading
                            ? "Počítáme cenu…"
                            : paymentMethod === "online"
                              ? `Zaplatíte ${czk(quote.total)} hned online přes platební bránu ComGate.`
                              : `Zaplatíte ${czk(quote.total)} na místě před začátkem kurzu.`}
                      </p>
                    </form>
                  )}
                </motion.section>
              </AnimatePresence>
            </motion.div>
          </>
        )}
        <TextSlot ids={["kurzy.rezervacemodal_2", "kurzy.rezervacemodal_3", "kurzy.rezervacemodal_12", "kurzy.rezervacemodal_8", "kurzy.rezervacemodal_13"]} />
        <TextSlot ids={["kurzy.rezervacemodal_9", "kurzy.rezervacemodal_10"]} className="kurzyModal__error" />
        <TextSlot id="kurzy.rezervacemodal_4" className="kurzyModal__consent" />
        <TextSlot ids={["kurzy.rezervacemodal_5", "kurzy.rezervacemodal_6"]} as="small" />
        <TextSlot id="kurzy.rezervacemodal_7" className="kurzyModal__storno" />
      </motion.section>
    </motion.div>
  )
}

/**
 * Cenový žebříček — „kolik to stojí" dřív, než si někdo vybere den.
 *
 * Na kroku 1 stojí nad kalendářem, protože to je první otázka. Na kroku 2
 * stojí u počtu osob, kde odpovídá na druhou: vyplatí se přibrat někoho
 * dalšího? `active` zvýrazní hladinu, do které právě spadám, takže je ten
 * rozdíl vidět, ne jen spočitatelný.
 */
function PriceLadder({
  tiers,
  active,
  note,
}: {
  tiers: PriceTier[]
  /** Hladina, ve které zákazník právě je — na kroku 1 žádná. */
  active?: PriceTier["key"]
  note?: ReactNode
}) {
  if (tiers.length === 0) return null
  return (
    <div className="kurzyModal__ladder">
      <ul>
        {tiers.map((tier) => (
          <li
            key={tier.key}
            className={tier.key === active ? "is-active" : undefined}
            aria-current={tier.key === active ? "true" : undefined}
          >
            <span>{tier.label}</span>
            <strong>{czk(tier.perPerson)}</strong>
            <em>za osobu</em>
          </li>
        ))}
      </ul>
      {note ? <p className="kurzyModal__ladderNote">{note}</p> : null}
    </div>
  )
}

function TermCard({
  term,
  active,
  onSelect,
  soldOutText,
}: {
  term: CourseTerm
  active: boolean
  onSelect: () => void
  /**
   * Věta u obsazeného termínu (`termin.obsazeno`). Karta je tlačítko, které
   * termín vybírá, takže se v místě neanotuje — klik v editoru by zároveň
   * vybral termín. Upravuje se ve formuláři bloku.
   */
  soldOutText: string
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      className={`kurzyModal__term${active ? " is-active" : ""}${
        term.sold_out ? " is-soldout" : ""
      }`}
      onClick={onSelect}
    >
      <span className="kurzyModal__termDate">{formatPrague(term.starts_at)}</span>
      <strong>{term.title}</strong>
      <span className="kurzyModal__termMeta">
        {term.location}
        {term.duration_minutes
          ? ` · ${formatDuration(term.duration_minutes)}`
          : ""}
      </span>
      <span className="kurzyModal__termPrices">
        {/* Jen dospělý a dítě (13. 11. 2026). */}
        {czk(term.price_single)} za dospělého
        {term.price_child != null
          ? ` · dítě do ${term.child_max_age ?? 15} let ${czk(term.price_child)}`
          : ""}
      </span>
      <span
        className={`kurzyModal__termSeats${term.sold_out ? " is-full" : ""}`}
      >
        {term.sold_out ? soldOutText : seatsLabel(term.seats_left)}
      </span>
    </button>
  )
}


/* The house motion family — the express-checkout stepper's values, plus the
   contact dialog's overlay entrance, hoisted so framer-motion re-diffs
   nothing per render. */
const overlayVariants: Variants = {
  hidden: { opacity: 0 },
  visible: { opacity: 1, transition: { duration: 0.3 } },
  exit: { opacity: 0, transition: { duration: 0.25, delay: 0.05 } },
}
const reducedOverlayVariants: Variants = {
  hidden: { opacity: 0 },
  visible: { opacity: 1, transition: { duration: 0.15 } },
  exit: { opacity: 0, transition: { duration: 0.1 } },
}
const backdropVariants: Variants = {
  hidden: { opacity: 0 },
  visible: { opacity: 1 },
  exit: { opacity: 0 },
}
/*
 * Motion geometry, in the units the thing it moves is measured in.
 *
 * The panel rises against the screen, so its offset is `vh`: the original
 * 26px read at a 900px-tall reference window, which is 26/900 = 2.9vh (22px
 * on a 768 laptop, 39px on a 1351 desktop). The exit keeps the ratio the
 * design had — 14/26 = 0.54 — rather than a second hand-picked number.
 *
 * The step slide happens *inside* the panel, so its reference is the panel,
 * not the window: 40px of the 760px panel is 5.3%, and a percentage on `x`
 * is a percentage of the element's own box, so the slide now scales with the
 * panel through the 2K ramp and down to a full-width phone. Exit keeps the
 * design's 30/40 = 0.75. Both ends of every animated value carry the same
 * unit, or framer stops interpolating and jumps.
 */
const PANEL_RISE_VH = 2.9
/** The confirmation's own rise, derived from the panel's: 18/26 of it. */
const SUMMARY_RISE = `${+(PANEL_RISE_VH * (18 / 26)).toFixed(2)}vh`
const PANEL_EXIT_VH = +(PANEL_RISE_VH * (14 / 26)).toFixed(2) // 1.56
const STEP_SLIDE_PCT = 5.3
const STEP_EXIT_PCT = +(STEP_SLIDE_PCT * 0.75).toFixed(2) // 3.98

const panelInVariants: Variants = {
  hidden: { opacity: 0, y: `${PANEL_RISE_VH}vh`, scale: 0.985 },
  visible: {
    opacity: 1,
    y: "0vh",
    scale: 1,
    transition: { duration: 0.5, ease: [0.22, 1, 0.36, 1] },
  },
  exit: {
    opacity: 0,
    y: `${PANEL_EXIT_VH}vh`,
    scale: 0.99,
    transition: { duration: 0.28, ease: [0.76, 0, 0.24, 1] },
  },
}
const reducedPanelInVariants: Variants = {
  hidden: { opacity: 0 },
  visible: { opacity: 1, transition: { duration: 0.15 } },
  exit: { opacity: 0, transition: { duration: 0.1 } },
}
const panelVariants: Variants = {
  enter: (dir: number) => ({ opacity: 0, x: `${dir * STEP_SLIDE_PCT}%` }),
  center: {
    opacity: 1,
    x: "0%",
    transition: { duration: 0.55, ease: [0.22, 1, 0.36, 1] },
  },
  exit: (dir: number) => ({
    opacity: 0,
    x: `${dir * -STEP_EXIT_PCT}%`,
    transition: { duration: 0.32, ease: [0.76, 0, 0.24, 1] },
  }),
}
const reducedPanelVariants: Variants = {
  enter: { opacity: 0 },
  center: { opacity: 1, transition: { duration: 0.15 } },
  exit: { opacity: 0, transition: { duration: 0.1 } },
}
const stageTransition = {
  layout: { duration: 0.55, ease: [0.22, 1, 0.36, 1] as [number, number, number, number] },
}
const indicatorTransition = {
  duration: 0.5,
  ease: [0.22, 1, 0.36, 1] as [number, number, number, number],
}
const instantTransition = { duration: 0 }
const instantLayoutTransition = { layout: { duration: 0 } }
