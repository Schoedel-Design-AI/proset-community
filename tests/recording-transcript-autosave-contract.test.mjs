import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const detailPath = path.resolve("app/recording/[id].tsx");
const source = fs.readFileSync(detailPath, "utf8");

test("recording detail renders inline autosaving transcript editor without manual save/cancel chrome", () => {
  assert.match(source, /testID="transcript-editor"/);
  assert.match(source, /testID="transcript-save-status"/);
  assert.match(source, /onChangeText=\{handleTranscriptChange\}/);
  assert.match(source, /onPress=\{focusTranscriptEditor\}/);
  assert.doesNotMatch(source, /\bisEditingTranscript\b/);
  assert.doesNotMatch(source, /\bcancelEditingTranscript\b/);
  assert.doesNotMatch(source, /\bsaveTranscriptEdit\b/);
});

test("transcript edits autosave continuously and flush on blur, background/hide, unmount, and convert", () => {
  assert.match(source, /const TRANSCRIPT_DRAFT_KEY_PREFIX = "@voicenote_transcript_draft_"/);
  assert.match(source, /const flushTranscriptSave = useCallback/);
  assert.match(source, /revealedTranscriptRef\.current = paragraphizeTranscript\(next\)/);
  assert.match(source, /applyLocalRecording\(targetId, \{ transcript: next \}\)/);
  assert.match(source, /new URL\(`\/api\/recordings\/\$\{encodeURIComponent\(targetId\)\}`, getApiUrl\(\)\)/);
  assert.match(source, /onBlur=\{\(\) => \{[\s\S]*?void flushTranscriptSave\(\);/);
  assert.match(source, /document\.addEventListener\("visibilitychange", onVisibilityChange\)/);
  assert.match(source, /window\.addEventListener\("pagehide", onPageHide\)/);
  assert.match(source, /AppState\.addEventListener\("change"/);

  const convertFlushMatches = source.match(/if \(transcriptDirtyRef\.current\) \{\s*void flushTranscriptSave\(\);\s*\}/g) || [];
  assert.ok(
    convertFlushMatches.length >= 2,
    `Expected flushTranscriptSave before both standard conversion and deck generation, found ${convertFlushMatches.length}`,
  );
});

test("live edited transcript feeds conversion source and export/copy/share actions immediately", () => {
  assert.match(source, /const liveEditedTranscript =/);
  assert.match(source, /transcript: isTextEntry \? "" : liveEditedTranscript/);
  assert.match(source, /const effectiveTranscript = isTextEntry[\s\S]*?: liveEditedTranscript;/);
});
