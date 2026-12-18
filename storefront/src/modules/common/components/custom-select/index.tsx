"use client"

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react"
import styles from "./style.module.scss"

/**
 * Vlastní rozbaleník místo nativního <select> (18. 12. 2026).
 *
 * Systémový seznam (modrý pruh, šedý rámeček) do obchodu nezapadal. Tohle je
 * tlačítko + seznam ve stylu obchodu, se vzorem ARIA „select-only combobox":
 * šipky, Home/End, Enter/mezerník, Escape, psaní prvních písmen, klik mimo.
 *
 * Uvnitř nejsou `span`y — řazení v obchodě schovává `.sort span` pod md.
 */
export type CustomSelectOption<T extends string> = { value: T; label: string }

type Props<T extends string> = {
  value: T
  options: CustomSelectOption<T>[]
  onChange: (value: T) => void
  "aria-label"?: string
  "aria-describedby"?: string
  className?: string
  /** Kam se seznam zarovná k tlačítku. */
  align?: "start" | "end"
}

export default function CustomSelect<T extends string>({
  value,
  options,
  onChange,
  className,
  align = "end",
  ...aria
}: Props<T>) {
  const listId = useId()
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(() => Math.max(0, options.findIndex((o) => o.value === value)))
  const rootRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const typed = useRef({ text: "", at: 0 })

  const selectedIndex = Math.max(0, options.findIndex((o) => o.value === value))
  const current = options[selectedIndex]

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener("pointerdown", onPointerDown)
    return () => document.removeEventListener("pointerdown", onPointerDown)
  }, [open])

  const openList = () => {
    setActive(selectedIndex)
    setOpen(true)
  }

  const choose = (index: number) => {
    const option = options[index]
    setOpen(false)
    buttonRef.current?.focus()
    if (option && option.value !== value) onChange(option.value)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const last = options.length - 1
    switch (event.key) {
      case "ArrowDown":
      case "ArrowUp": {
        event.preventDefault()
        if (!open) return openList()
        const step = event.key === "ArrowDown" ? 1 : -1
        setActive((i) => Math.min(last, Math.max(0, i + step)))
        return
      }
      case "Home":
      case "End":
        if (!open) return
        event.preventDefault()
        setActive(event.key === "Home" ? 0 : last)
        return
      case "Enter":
      case " ":
        event.preventDefault()
        if (open) choose(active)
        else openList()
        return
      case "Escape":
        if (open) {
          event.preventDefault()
          setOpen(false)
        }
        return
      case "Tab":
        if (open) setOpen(false)
        return
    }
    // Psaní písmen skočí na první položku, která tak začíná.
    if (event.key.length === 1 && !event.metaKey && !event.ctrlKey && !event.altKey) {
      const now = Date.now()
      const t = typed.current
      t.text = (now - t.at > 700 ? "" : t.text) + event.key.toLowerCase()
      t.at = now
      const hit = options.findIndex((o) => o.label.toLowerCase().startsWith(t.text))
      if (hit >= 0) {
        if (open) setActive(hit)
        else if (options[hit].value !== value) onChange(options[hit].value)
      }
    }
  }

  return (
    <div ref={rootRef} className={`${styles.root} ${className ?? ""}`}>
      <button
        ref={buttonRef}
        type="button"
        role="combobox"
        className={styles.button}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        aria-activedescendant={open ? `${listId}-${active}` : undefined}
        onClick={() => (open ? setOpen(false) : openList())}
        onKeyDown={onKeyDown}
        {...aria}
      >
        {current?.label}
        <svg className={styles.chevron} data-open={open} aria-hidden="true" viewBox="0 0 12 12" fill="none">
          <path d="M2.5 4.5 6 8l3.5-3.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>

      <ul
        id={listId}
        role="listbox"
        aria-label={aria["aria-label"]}
        className={styles.list}
        data-align={align}
        data-lenis-prevent
        hidden={!open}
      >
        {options.map((option, index) => {
          const selected = index === selectedIndex
          return (
            <li
              key={option.value}
              id={`${listId}-${index}`}
              role="option"
              aria-selected={selected}
              data-active={open && index === active}
              className={styles.option}
              onPointerEnter={() => setActive(index)}
              /* Fokus zůstává na tlačítku — klik do seznamu ho nesmí vzít. */
              onPointerDown={(event) => event.preventDefault()}
              onClick={() => choose(index)}
            >
              {option.label}
              {selected ? (
                <svg className={styles.check} aria-hidden="true" viewBox="0 0 12 12" fill="none">
                  <path d="m2.5 6.2 2.3 2.3 4.7-5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              ) : null}
            </li>
          )
        })}
      </ul>
    </div>
  )
}
