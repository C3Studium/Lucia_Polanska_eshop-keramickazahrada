import { Img, Link, Section } from "@react-email/components"
import { OwnerAlert, OwnerButton, OwnerEnd, OwnerField, OwnerHeading, OwnerLayout, OwnerLead, OwnerTitle } from "../components/owner-ui"
import type { MerchantOrderSummary } from "../shared/types"

/**
 * The merchant's own notification e-mail (WorkflowPlan.md §15).
 *
 * One template for every merchant notification: a line of context, the order if
 * there is one, and a link into the admin, where the actual work happens.
 *
 * Layout (19. 12. 2026): one column for phones — no brand header, the title (what
 * happened, paid or not) in small bold type, every value under its label.
 */
interface MerchantNotificationEmailProps {
  title?: string;
  description?: string;
  urgent?: boolean;
  /** Fotky jako obrázky (poptávka zakázky) — klik otevře plnou velikost. */
  images?: string[];
  /** Celá objednávka (e-mail „Nová objednávka", 19. 11. 2026). */
  order?: MerchantOrderSummary | null;
}

/**
 * Celá objednávka, seřazená podle toho, co majitelka potřebuje vědět první
 * (19. 12. 2026): co se prodalo → kolik a jestli je zaplaceno → jak se posílá →
 * teprve potom komu, kam a rozpis částek.
 */
const ObjednavkaBlok = ({ order }: { order: MerchantOrderSummary }) => (
  <>
    <OwnerHeading>Položky</OwnerHeading>
    {order.items.map((item, index) => (
      <OwnerField key={index} value={`${item.label}\n${item.total}`} />
    ))}
    <OwnerField label="Celkem" value={order.total} strong />
    <OwnerField label="Platba" value={order.payment} />
    <OwnerField label="Doprava" value={`${order.shipping_method}\n${order.shipping_price}`} />
    <OwnerEnd />

    <OwnerHeading>Zákazník</OwnerHeading>
    <OwnerField label="Jméno a kontakt" value={[order.customer, order.contact].filter(Boolean).join("\n")} />
    {/* Poznámka z kroku „Poznámka" v pokladně (19. 11. 2026). */}
    {order.customer_note ? <OwnerField label="Poznámka od zákazníka" value={order.customer_note} /> : null}
    {order.shipping_address ? <OwnerField label="Doručit na" value={order.shipping_address} /> : null}
    {order.billing_address ? <OwnerField label="Fakturační adresa" value={order.billing_address} /> : null}
    <OwnerField label="Objednávka" value={order.created ? `${order.number}\n${order.created}` : order.number} />
    <OwnerEnd />

    <OwnerHeading>Rozpis částek</OwnerHeading>
    <OwnerField label="Mezisoučet" value={order.subtotal} />
    {order.packaging ? <OwnerField label="Balné" value={order.packaging} /> : null}
    {order.service ? <OwnerField label="Doběrečné" value={order.service} /> : null}
    {order.discount ? <OwnerField label={order.discount_label || "Sleva"} value={order.discount} tone="olive" /> : null}
    <OwnerField label="Doprava" value={order.shipping} />
    <OwnerField label="Celkem" value={order.total} />
    <OwnerEnd />
  </>
)

function MerchantNotificationEmailComponent({
  title,
  description,
  urgent,
  images,
  order,
}: MerchantNotificationEmailProps) {
  const photos = (Array.isArray(images) ? images : []).filter(
    (url) => typeof url === "string" && /^https?:\/\//.test(url)
  );
  /* Řádky s adresou fotky, které e-mail ukazuje jako obrázek, z textu pryč —
     text zůstává celý pro zvonek a stránku Poptávky v adminu. */
  const text = photos.length
    ? (description ?? "")
        .split("\n")
        .filter((line) => !photos.includes(line.trim()))
        .join("\n")
    : description;
  const adminUrl = process.env.BACKEND_PUBLIC_URL || process.env.MEDUSA_BACKEND_URL || "";
  const heading = title || "Upozornění z e-shopu";

  return (
    <OwnerLayout preview={description || heading}>
      <OwnerTitle>{heading}</OwnerTitle>
      {urgent ? <OwnerAlert>Vyžaduje pozornost.</OwnerAlert> : null}

      {text ? <OwnerLead>{text}</OwnerLead> : null}

      {photos.length ? (
        <Section style={{ margin: "8px 0 16px" }}>
          {photos.map((url, index) => (
            <Link key={url} href={url} style={{ display: "block", margin: "0 0 12px" }}>
              <Img src={url} alt={`Fotka ${index + 1}`} width="520" style={{ display: "block", width: "100%", maxWidth: "520px", height: "auto" }} />
            </Link>
          ))}
        </Section>
      ) : null}

      {order ? <ObjednavkaBlok order={order} /> : null}

      {order?.admin_url ? (
        <OwnerButton href={order.admin_url}>Otevřít objednávku</OwnerButton>
      ) : adminUrl ? (
        <OwnerButton href={`${adminUrl.replace(/\/+$/, "")}/app/prehled`}>Otevřít přehled</OwnerButton>
      ) : null}
    </OwnerLayout>
  );
}

export const merchantNotificationEmail = (props: MerchantNotificationEmailProps) => (
  <MerchantNotificationEmailComponent {...props} />
);

// Mock data for preview/development
const mockNotification: MerchantNotificationEmailProps = {
  title: "Nová zaplacená objednávka #1042",
  description: "Jana Nováková · 1 890 Kč · 3 položky",
};

const Preview = () => (
  <MerchantNotificationEmailComponent {...mockNotification} />
);
Preview.displayName = "Preview"
export default Preview
