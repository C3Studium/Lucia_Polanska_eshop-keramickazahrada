import type { CommissionBalance } from "./made-to-order"

/**
 * Zakázka je doplacená (12. 12. 2026, Matěj): děkovná stránka po doplatku
 * nemá opakovat „Teď se do toho pustím" — místo toho řekne, že je zaplaceno
 * a už se jen vyrábí. Platí jen když opravdu přišel doplatek, nic nezbývá
 * a žádná zakázka není zrušená.
 */
export const isCommissionFullyPaid = (
  balance: CommissionBalance | null | undefined
): boolean => {
  if (!balance?.is_commission) return false
  const list =
    Array.isArray(balance.commissions) && balance.commissions.length
      ? balance.commissions
      : [balance]
  if (list.some((commission) => commission.cancelled_at)) return false
  const sum = (key: "balance_paid" | "outstanding") =>
    balance.totals?.[key] ??
    list.reduce((total, commission) => total + (Number(commission[key]) || 0), 0)
  return sum("balance_paid") > 0.005 && sum("outstanding") <= 0.005
}
