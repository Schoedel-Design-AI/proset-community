// Spending-cap enforcement (audit G1: the field was stored + displayed but
// never read by any spend gate). Units: AI Credits. When set (>0), reject a
// pending charge that would push this calendar month's spend past the cap.
// Purchased-credit buckets do not bypass it — the cap bounds total spend.
export type CapDecision =
  | { allowed: true }
  | { allowed: false; reason: "cap_reached"; cap: number; monthSpent: number };

export function enforceSpendingCap(
  cap: number | null | undefined,
  monthSpent: number,
  pendingCharge: number,
): CapDecision {
  if (typeof cap !== "number" || !Number.isFinite(cap) || cap <= 0) return { allowed: true };
  if (monthSpent + pendingCharge <= cap) return { allowed: true };
  return { allowed: false, reason: "cap_reached", cap, monthSpent };
}
