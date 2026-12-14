import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// Contract (2026-12-04): generated passwords stay cloaked on sign-up. The
// generator fills the fields; the user copies via the existing copy affordance
// or reveals via the eye. Generation must never force-reveal either field.

const root = process.cwd();
const source = readFileSync(join(root, "app/login.tsx"), "utf8");

test("handleGeneratePassword never forces the password row visible", () => {
  const fn = source.match(/const handleGeneratePassword = async \(\) => \{[\s\S]*?\n  \};/);
  assert.ok(fn, "handleGeneratePassword must exist");
  assert.doesNotMatch(fn[0], /setShowPassword\(true\)/);
  assert.doesNotMatch(fn[0], /setShowConfirmPassword\(true\)/);
});

test("copy and eye affordances still exist in register mode", () => {
  assert.match(source, /styles\.copyBtn[\s\S]*accessibilityLabel=\{t\("login\.copyPassword"\)\}/);
  assert.match(source, /name=\{showPassword \? "eye-off" : "eye"\}/);
  assert.match(source, /secureTextEntry=\{!showPassword\}/);
});
