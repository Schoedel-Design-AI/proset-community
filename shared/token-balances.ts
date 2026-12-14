export type TokenBalanceFields = {
  tokenBalance?: number | null;
  tokenAllowanceMonth?: string | null;
  monthlyTokenBalance?: number | null;
  starterTokenBalance?: number | null;
  purchasedTokenBalance?: number | null;
};

export type TokenBuckets = {
  monthly: number;
  starter: number;
  purchased: number;
  total: number;
  allowanceMonth: string;
  credited: boolean;
  migrated: boolean;
};

function wholeNonNegative(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.max(0, Math.round(value))
    : 0;
}

function hasSplitBalance(fields: TokenBalanceFields): boolean {
  return typeof fields.monthlyTokenBalance === "number"
    || typeof fields.starterTokenBalance === "number"
    || typeof fields.purchasedTokenBalance === "number";
}

/**
 * Resolve the credit pools and lazily reset the monthly pool. Existing
 * single-balance accounts migrate conservatively: their positive balance is
 * treated as purchased (non-expiring) credit and is not granted a second
 * allowance until the next UTC month.
 *
 * Spend order (in applyTokenDebit):
 *   1. monthly (expiring UTC month drip, e.g. 2,500/mo on free)
 *   2. starter (one-time 10,000 welcome grant; never expires, never unlocks Base)
 *   3. purchased (bought credit packs; never expires)
 */
export function resolveTokenBuckets(
  fields: TokenBalanceFields,
  monthKey: string,
  monthlyAllowance: number,
): TokenBuckets {
  const migrated = !hasSplitBalance(fields);
  let monthly = migrated ? 0 : wholeNonNegative(fields.monthlyTokenBalance);
  const starter = migrated ? 0 : wholeNonNegative(fields.starterTokenBalance);
  const purchased = migrated
    ? wholeNonNegative(fields.tokenBalance)
    : wholeNonNegative(fields.purchasedTokenBalance);
  const storedAllowanceMonth = fields.tokenAllowanceMonth || null;
  let allowanceMonth = storedAllowanceMonth || monthKey;
  let credited = false;

  if (!migrated && storedAllowanceMonth !== monthKey) {
    monthly = wholeNonNegative(monthlyAllowance);
    allowanceMonth = monthKey;
    credited = true;
  }

  return {
    monthly,
    starter,
    purchased,
    total: monthly + starter + purchased,
    allowanceMonth,
    credited,
    migrated,
  };
}

/**
 * Credit tokens into the PURCHASED bucket (the bucket that persists across
 * month resets — admin support grants land here, same semantics as pack
 * purchases; audit G3). Reversed by applyTokenDebit when an operator revokes.
 */
export function applyTokenCredit(buckets: TokenBuckets, tokenCredit: number): TokenBuckets {
  const credit = wholeNonNegative(tokenCredit);
  const purchased = buckets.purchased + credit;
  return {
    ...buckets,
    purchased,
    total: buckets.monthly + buckets.starter + purchased,
    credited: buckets.credited,
  };
}

export function applyTokenDebit(buckets: TokenBuckets, tokenCost: number): TokenBuckets {
  let remaining = wholeNonNegative(tokenCost);
  const monthlyUsed = Math.min(buckets.monthly, remaining);
  const monthly = buckets.monthly - monthlyUsed;
  remaining -= monthlyUsed;
  const starterUsed = Math.min(buckets.starter, remaining);
  const starter = buckets.starter - starterUsed;
  remaining -= starterUsed;
  const purchasedUsed = Math.min(buckets.purchased, remaining);
  const purchased = buckets.purchased - purchasedUsed;

  return {
    ...buckets,
    monthly,
    starter,
    purchased,
    total: monthly + starter + purchased,
    credited: buckets.credited,
  };
}

export function applyPurchasedTokenCredit(
  fields: TokenBalanceFields,
  amount: number,
  monthKey: string,
): Pick<TokenBuckets, "monthly" | "starter" | "purchased" | "total" | "allowanceMonth"> {
  const migrated = !hasSplitBalance(fields);
  const monthly = migrated ? 0 : wholeNonNegative(fields.monthlyTokenBalance);
  const starter = migrated ? 0 : wholeNonNegative(fields.starterTokenBalance);
  const purchased = (migrated
    ? wholeNonNegative(fields.tokenBalance)
    : wholeNonNegative(fields.purchasedTokenBalance)) + wholeNonNegative(amount);
  return {
    monthly,
    starter,
    purchased,
    total: monthly + starter + purchased,
    allowanceMonth: fields.tokenAllowanceMonth || monthKey,
  };
}

export function tokenBucketUpdates(buckets: Pick<TokenBuckets, "monthly" | "starter" | "purchased" | "total" | "allowanceMonth">) {
  return {
    monthlyTokenBalance: buckets.monthly,
    starterTokenBalance: buckets.starter,
    purchasedTokenBalance: buckets.purchased,
    tokenBalance: buckets.total,
    tokenAllowanceMonth: buckets.allowanceMonth,
  };
}
