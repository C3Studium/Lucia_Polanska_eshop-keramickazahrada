import { Container, Head, Html, Link, Preview, Section, Text } from "@react-email/components"
import * as React from "react"
import { brand } from "./email-ui"

/**
 * Kabát e-mailů pro majitelku (19. 12. 2026): jeden sloupec, žádná hlavička se
 * značkou, žádný nadpis opakující předmět, žádná zákaznická patička. Čte se hlavně
 * na telefonu — popisek nad hodnotou, vše pod sebou, nic vedle sebe.
 */
export const OwnerLayout = ({ preview, children }: { preview: string; children: React.ReactNode }) => (
  <Html lang="cs">
    <Head />
    <Preview>{preview}</Preview>
    <body style={{ backgroundColor: "#ffffff", margin: 0, padding: "16px 12px", fontFamily: brand.sans }}>
      <Container style={{ width: "100%", maxWidth: "560px" }}>
        {children}
        <Text style={{ fontFamily: brand.sans, fontSize: "12px", lineHeight: "18px", color: brand.faint, margin: "28px 0 0" }}>
          Automaticky z e-shopu Keramická zahrada.
        </Text>
      </Container>
    </body>
  </Html>
)

/** Úvodní věta (kontext upozornění). */
export const OwnerLead = ({ children }: { children: React.ReactNode }) => (
  <Text style={{ fontFamily: brand.sans, fontSize: "16px", lineHeight: "24px", color: brand.ink, margin: "0 0 16px", whiteSpace: "pre-line" }}>
    {children}
  </Text>
)

/** Upozornění, které chce rychlou reakci. */
export const OwnerAlert = ({ children }: { children: React.ReactNode }) => (
  <Text
    style={{
      fontFamily: brand.sans,
      fontSize: "15px",
      lineHeight: "22px",
      fontWeight: 700,
      color: brand.danger,
      margin: "0 0 16px",
      padding: "10px 12px",
      border: `1px solid ${brand.danger}`,
    }}
  >
    {children}
  </Text>
)

/** Nadpis skupiny (Objednávka, Položky…). */
export const OwnerHeading = ({ children }: { children: React.ReactNode }) => (
  <Text
    style={{
      fontFamily: brand.sans,
      fontSize: "13px",
      lineHeight: "18px",
      fontWeight: 700,
      letterSpacing: "1.2px",
      textTransform: "uppercase",
      color: brand.olive,
      margin: "24px 0 4px",
    }}
  >
    {children}
  </Text>
)

/**
 * Jeden údaj: popisek nahoře, hodnota pod ním přes celou šíři. Víceřádkové
 * hodnoty (adresa) se lámou `\n`.
 */
export const OwnerField = ({
  label,
  value,
  strong,
  tone,
}: {
  label?: React.ReactNode
  value: React.ReactNode
  strong?: boolean
  tone?: "olive" | "clay" | "danger"
}) => {
  const color = tone === "olive" ? brand.olive : tone === "clay" ? brand.clay : tone === "danger" ? brand.danger : brand.ink
  return (
    <Section style={{ borderTop: `1px solid ${brand.line}`, padding: "10px 0" }}>
      {label ? <Text style={{ fontFamily: brand.sans, fontSize: "12px", lineHeight: "16px", color: brand.faint, margin: "0 0 2px" }}>{label}</Text> : null}
      <Text
        style={{
          fontFamily: brand.sans,
          fontSize: strong ? "19px" : "16px",
          lineHeight: strong ? "26px" : "23px",
          fontWeight: strong ? 700 : 400,
          color,
          margin: 0,
        }}
      >
        {typeof value === "string" ? <Lines value={value} /> : value}
      </Text>
    </Section>
  )
}

/** Text s `\n` → skutečná zalomení (klienti `pre-line` v tabulkách nectí). */
export const Lines = ({ value }: { value: string }) => {
  const lines = String(value ?? "").split("\n").map((l) => l.trim()).filter(Boolean)
  return (
    <>
      {lines.map((line, i) => (
        <span key={i}>
          {line}
          {i < lines.length - 1 ? <br /> : null}
        </span>
      ))}
    </>
  )
}

/** Tlačítko přes celou šíři — na telefonu se trefí palcem. */
export const OwnerButton = ({ href, children }: { href: string; children: React.ReactNode }) => (
  <Section style={{ margin: "24px 0 0" }}>
    <Link
      href={href}
      style={{
        display: "block",
        textAlign: "center",
        backgroundColor: brand.ink,
        color: "#ffffff",
        fontFamily: brand.sans,
        fontSize: "16px",
        lineHeight: "22px",
        fontWeight: 700,
        padding: "14px 16px",
        textDecoration: "none",
      }}
    >
      {children}
    </Link>
  </Section>
)

/** Uzavírací linka pod skupinou údajů. */
export const OwnerEnd = () => <Section style={{ borderTop: `1px solid ${brand.line}`, height: "1px" }} />

/** Nadpis upozornění („Nová zaplacená objednávka #138") — menší, ať je na telefonu hned vidět, co se stalo. */
export const OwnerTitle = ({ children }: { children: React.ReactNode }) => (
  <Text style={{ fontFamily: brand.sans, fontSize: "18px", lineHeight: "25px", fontWeight: 700, color: brand.ink, margin: "0 0 8px" }}>
    {children}
  </Text>
)
