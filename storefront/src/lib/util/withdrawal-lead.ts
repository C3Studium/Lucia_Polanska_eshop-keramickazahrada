/**
 * Věta nad tlačítkem „Odstoupit od smlouvy".
 *
 * Vytažená z `withdrawal/entry.tsx` (13. 11. 2026): při převodu vět do
 * administrace se šablona rozbila — zákazník viděl doslovné
 * `{texty["order.withdrawal_2"]}` a uložená věta končila znakem „$".
 * Proto se tu vrací jen klíč věty z Textů obchodu a to, co za ni patří z kódu.
 */
type EntryState =
  | { kind: "available"; deadlineText?: string | null }
  | { kind: string; text?: string; deadlineText?: string | null }

export const withdrawalLead = (
  state: EntryState,
  basis: string | null | undefined
): { id?: "order.withdrawal_1" | "order.withdrawal_2"; text: string } => {
  if (state.kind !== "available") return { text: (state as { text?: string }).text ?? "" }
  if (basis === "not_shipped" || basis === "in_transit") return { id: "order.withdrawal_1", text: "" }
  if (state.deadlineText) {
    return { id: "order.withdrawal_2", text: ` ${state.deadlineText} (14 dnů od převzetí zboží).` }
  }
  return { text: "Od smlouvy můžete odstoupit bez udání důvodu do 14 dnů od převzetí zboží." }
}
