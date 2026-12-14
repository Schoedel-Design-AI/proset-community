import assert from "node:assert/strict";
import test from "node:test";

import {
  MAX_RECORD_SCRIPT_LENGTH,
  RECORD_SCRIPT_STORAGE_KEY,
  normalizeStoredScript,
  shouldCloseScriptPanel,
} from "../../lib/record-script";

test("non-string stored values become an empty script", () => {
  for (const value of [null, undefined, 42, { text: "hello" }]) {
    assert.equal(normalizeStoredScript(value), "");
  }
});

test("whitespace is trimmed from the ends only; line breaks inside are kept", () => {
  assert.equal(normalizeStoredScript("  Line one\n\nLine two  \n"), "Line one\n\nLine two");
});

test("an empty or blank script becomes an empty string", () => {
  assert.equal(normalizeStoredScript(""), "");
  assert.equal(normalizeStoredScript("   \n  "), "");
});

test("text longer than the limit is cut to the limit", () => {
  assert.equal(
    normalizeStoredScript("a".repeat(MAX_RECORD_SCRIPT_LENGTH + 500)).length,
    MAX_RECORD_SCRIPT_LENGTH,
  );
});

test("text exactly at the limit is kept whole", () => {
  assert.equal(normalizeStoredScript("b".repeat(MAX_RECORD_SCRIPT_LENGTH)).length, MAX_RECORD_SCRIPT_LENGTH);
});

test("the panel closes by itself when the take has ended", () => {
  for (const state of ["processing", "discarded", "completed"]) {
    assert.equal(shouldCloseScriptPanel(state), true, state);
  }
});

test("the panel stays open while the take can still go on", () => {
  for (const state of ["idle", "preparing", "recording", "paused"]) {
    assert.equal(shouldCloseScriptPanel(state), false, state);
  }
});

test("the storage key is a fixed string, which is what AsyncStorage addresses", () => {
  assert.equal(typeof RECORD_SCRIPT_STORAGE_KEY, "string");
  assert.equal(RECORD_SCRIPT_STORAGE_KEY, "@proset_notes_record_script");
});
