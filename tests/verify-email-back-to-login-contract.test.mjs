import { readFileSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";
import { test } from "node:test";

const src = readFileSync(join(process.cwd(), "app", "verify-email.tsx"), "utf8");

test("logged-out verify-email offers a back-to-sign-in action", () => {
  assert.match(
    src,
    /const handleBackToLogin = useCallback\(\(\) => \{\s*router\.replace\("\/login"\);\s*\}, \[router\]\);/,
    "verify-email needs a handler that returns to /login",
  );
  assert.match(
    src,
    /!success && !alreadyVerified && !user[\s\S]*?testID="verify-email-back-to-login"/,
    "the back action must render for logged-out users on the action-needed state",
  );
  assert.match(
    src,
    /testID="verify-email-back-to-login"[\s\S]*?t\("login\.backToSignIn"\)/,
    "the back action must use the shared Back to Sign In label",
  );
});
