/**
 * Security rule for turning an activation link into a session
 * (`POST /api/auth/verify-email-link`).
 *
 * Kept as a pure function so the rule is unit-tested rather than reviewed: the
 * endpoint mints a Firebase session for whoever presents the link, so "which
 * link is allowed to do that" is the whole security story.
 */

export type VerificationExchangeDecision =
  | { allow: true }
  | { allow: false; code: "WRONG_ACTION_CODE" | "NO_ACCOUNT" | "MFA_REQUIRED" };

export const MAX_RECENT_AUTH_AGE_SECONDS = 5 * 60;

/**
 * Verify that a Firebase ID token was minted via a recent interactive login /
 * re-authentication (within `maxAgeSeconds`, default 5 minutes). Allows up to
 * 60 seconds of benign clock skew if the IdP clock is slightly ahead.
 */
export function isRecentFirebaseAuth(
  authTime: number | null | undefined,
  nowSeconds: number = Math.floor(Date.now() / 1000),
  maxAgeSeconds: number = MAX_RECENT_AUTH_AGE_SECONDS,
): boolean {
  if (typeof authTime !== "number" || !Number.isFinite(authTime) || authTime <= 0) {
    return false;
  }
  const ageSeconds = nowSeconds - authTime;
  return ageSeconds >= -60 && ageSeconds <= maxAgeSeconds;
}

export function decideVerificationExchange(input: {
  /** requestType as reported by Identity Toolkit for the presented code. */
  requestType: string;
  /** The app has a user row for the code's email address. */
  hasAccount: boolean;
  /** The same identity exists in Firebase Auth (session can be minted). */
  hasFirebaseIdentity: boolean;
  /** The code's request type that proves mailbox ownership of the address. */
  expectedRequestType: string;
  /** Whether the account has second-factor MFA enrolled (must not bypass MFA). */
  hasMfaEnrolled?: boolean;
}): VerificationExchangeDecision {
  // Only "verify this email address" codes may sign anyone in. Password-reset
  // and verify-and-change-email codes must keep flowing through their own paths.
  if (input.requestType !== input.expectedRequestType) {
    return { allow: false, code: "WRONG_ACTION_CODE" };
  }
  // A link for an address with no account here cannot produce a session. This
  // includes the email-change case, where the address is not a user yet.
  if (!input.hasAccount || !input.hasFirebaseIdentity) {
    return { allow: false, code: "NO_ACCOUNT" };
  }
  // Never mint a custom token that would bypass enrolled second-factor MFA.
  // The caller may still mark emailVerified=true, then require normal sign-in.
  if (input.hasMfaEnrolled) {
    return { allow: false, code: "MFA_REQUIRED" };
  }
  // An already-verified non-MFA account is allowed once: the server atomically
  // records the hashed code as consumed before minting a custom token, and the
  // client applies the code immediately after to consume it in Firebase too.
  return { allow: true };
}
