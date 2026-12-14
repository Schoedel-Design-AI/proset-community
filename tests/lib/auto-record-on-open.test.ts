/**
 * lib/auto-record-on-open.ts — pure decision logic (no RN imports).
 *
 * Contract: opt-in only (default OFF), granted permission required (never
 * prompted by this path), idle session required, auth resolved + signed in.
 */

import assert from "node:assert/strict";
import test from "node:test";

import {
  AUTO_RECORD_ON_OPEN_STORAGE_KEY,
  parseAutoRecordSetting,
  shouldAttemptAutoRecord,
  type AutoRecordDecision,
} from "../../lib/auto-record-on-open";

const grant = (overrides: Partial<AutoRecordDecision> = {}): AutoRecordDecision => ({
  settingEnabled: true,
  authResolved: true,
  signedIn: true,
  micPermission: "granted",
  recordingState: "idle",
  ...overrides,
});

test("default is off: no attempt while the stored preference is absent/unset", () => {
  assert.equal(parseAutoRecordSetting(undefined), false);
  assert.equal(parseAutoRecordSetting(null), false);
  assert.equal(parseAutoRecordSetting("false"), false);
  assert.equal(parseAutoRecordSetting(""), false);
  // Only the exact string "true" enables it.
  assert.equal(parseAutoRecordSetting("TRUE"), false);
  assert.equal(parseAutoRecordSetting("true"), true);
  assert.equal(parseAutoRecordSetting(true), false);
  assert.equal(shouldAttemptAutoRecord(grant({ settingEnabled: false })), false);
});

test("attempts when every condition lines up", () => {
  assert.equal(shouldAttemptAutoRecord(grant()), true);
});

test("never attempts without an already-granted mic permission", () => {
  assert.equal(shouldAttemptAutoRecord(grant({ micPermission: "undetermined" })), false);
  assert.equal(shouldAttemptAutoRecord(grant({ micPermission: "denied" })), false);
});

test("never attempts while auth is resolving or signed out", () => {
  assert.equal(shouldAttemptAutoRecord(grant({ authResolved: false })), false);
  assert.equal(shouldAttemptAutoRecord(grant({ signedIn: false })), false);
});

test("never attempts over a live or preparing session", () => {
  for (const state of ["recording", "paused", "preparing"]) {
    assert.equal(shouldAttemptAutoRecord(grant({ recordingState: state })), false, state);
  }
});

test("the storage key is stable", () => {
  assert.equal(AUTO_RECORD_ON_OPEN_STORAGE_KEY, "@barry_auto_record_on_open");
});
