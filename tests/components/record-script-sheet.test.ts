// Source contract for the Record screen's script panel. This repo has no
// component renderer, so (as in tests/components/interrupted-recording-banner
// .test.ts) the test reads the source as text. The rules that can run are
// covered by tests/lib/record-script.test.ts.
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const read = (p: string) => readFileSync(join(root, p), "utf8");

const sheet = read("components/RecordScriptSheet.tsx");
const record = read("app/record.tsx");
const i18n = read("lib/i18n.tsx");
const flags = read("lib/feature-flags.ts");
const clipboard = read("lib/clipboard.ts");
const keepAwake = read("lib/keep-awake.ts");

const STRINGS: Array<[string, string, string]> = [
  ["record.script.title", "Script", "Guion"],
  ["record.script.open", "Read a script", "Leer un guion"],
  ["record.script.collapse", "Hide script", "Ocultar el guion"],
  [
    "record.script.placeholder",
    "Paste or type the text you want to read.",
    "Pega o escribe el texto que quieres leer.",
  ],
  ["record.script.paste", "Paste", "Pegar"],
  ["record.script.edit", "Edit", "Editar"],
  ["record.script.finishEdit", "Done editing", "Terminar de editar"],
  ["record.script.clear", "Clear", "Borrar"],
  ["record.script.clearYes", "Clear script", "Borrar guion"],
  [
    "record.script.clearConfirm",
    "Clear the script from this device?",
    "¿Borrar el guion de este dispositivo?",
  ],
  ["record.script.keep", "Keep it", "Conservarlo"],
];

test("(i) Clear asks first on the panel's own row and removes only the script", () => {
  // Two taps: one opens the question, the second removes the text. Nothing is
  // removed on the first tap.
  const request = sheet.match(/onPress=\{requestClear\}/g) ?? [];
  assert.equal(request.length, 2, "Clear is offered while reading and while editing");
  assert.match(
    sheet,
    /const requestClear = \(\) => \{[^}]*setConfirmClear\(true\);[^}]*\};/,
  );
  // Confirming stores an empty script; it never touches the recording.
  assert.match(
    sheet,
    /const clearScript = \(\) => \{[^}]*setDraft\(""\);[^}]*onSave\(""\);[^}]*\};/,
  );
  assert.match(
    sheet,
    /onPress=\{clearScript\}[\s\S]{0,400}?testID="record-script-clear-yes"/,
  );
  assert.match(
    sheet,
    /onPress=\{\(\) => setConfirmClear\(false\)\}[\s\S]{0,300}?testID="record-script-clear-cancel"/,
  );
  const doneCalls = sheet.match(/onDone\(\)/g) ?? [];
  assert.equal(doneCalls.length, 1, "Clear does not end the recording");
  // Clear is offered only when there is something to remove.
  assert.match(sheet, /const hasScript = text\.trim\(\) !== "";/);
  assert.match(sheet, /\{!confirmClear && hasScript && \(/);
  // While the question is open, the other buttons on the row wait.
  assert.equal((sheet.match(/\{confirmClear \? null : /g) ?? []).length, 2, "text box tools");
  assert.match(sheet, /\{!confirmClear && \(\s*<Pressable\s*onPress=\{startEdit\}/, "Edit in reading view");
  // The question closes on every way the panel closes. The automatic close
  // resets it before it decides whether an edit was in progress.
  assert.match(
    sheet,
    /useEffect\(\(\) => \{\s*if \(visible\) return;[^}]*setConfirmClear\(false\);\s*if \(!edit\) return;/,
  );
  for (const handler of ["handleCollapse", "handleDone", "clearScript"]) {
    const body = sheet.match(new RegExp(`const ${handler} = \\(\\) => \\{[\\s\\S]*?\\n  \\};`))?.[0] ?? "";
    assert.ok(body.includes("setConfirmClear(false)"), `${handler} closes the question`);
  }
  // The question is announced, and its answers are labelled buttons with a
  // thumb-sized target.
  assert.match(sheet, /accessibilityLiveRegion="polite"[\s\S]{0,80}testID="record-script-clear-confirm"/);
  for (const id of ["record-script-clear", "record-script-clear-yes", "record-script-clear-cancel"]) {
    const tag = new RegExp('accessibilityRole="button"[\\s\\S]{0,160}testID="' + id + '"');
    assert.match(sheet, tag, `${id} is a button`);
  }
  // The confirming answer has its own label, so it does not read like the
  // button that opened the question.
  assert.match(sheet, /accessibilityLabel=\{t\("record\.script\.clearYes"\)\}[\s\S]{0,60}testID="record-script-clear-yes"/);
  assert.match(sheet, /minHeight: 48,/);
});

test("(a) the panel is a bottom sheet that can be closed by the system back gesture", () => {
  assert.match(
    sheet,
    /<Modal visible=\{visible\} transparent animationType="slide" onRequestClose=\{handleCollapse\}>/,
  );
  assert.match(sheet, /justifyContent:\s*["']flex-end["']/);
});

test("(b) every label exists in English and Spanish, and the two differ", () => {
  for (const [key, en, es] of STRINGS) {
    assert.ok(i18n.includes(`"${key}": "${en}"`), `missing English: ${key}`);
    assert.ok(i18n.includes(`"${key}": "${es}"`), `missing Spanish: ${key}`);
    assert.notEqual(en, es);
  }
});

test("(c) the screen stays awake only while the panel is open, on native and on web", () => {
  assert.match(sheet, /import \{ useKeepScreenAwake \} from "@\/lib\/keep-awake"/);
  assert.match(sheet, /useKeepScreenAwake\(visible\)/);
  // Native uses the library's activate/deactivate pair.
  assert.match(keepAwake, /from "@sayem314\/react-native-keep-awake"/);
  assert.match(keepAwake, /if \(!active\) return/);
  // The library's web entry file is an empty stub, so web uses the browser's own wake lock and re-requests it when the tab is visible again.
  assert.match(keepAwake, /navigator\.wakeLock/);
  assert.match(keepAwake, /visibilitychange/);
});

test("(d) paste uses the shared clipboard helper and is offered only for an empty script", () => {
  assert.match(sheet, /import \{ getStringAsync \} from "@\/lib\/clipboard"/);
  assert.ok(clipboard.includes("export async function getStringAsync"));
  assert.match(sheet, /testID="record-script-paste"/);
  assert.match(sheet, /confirmClear \? null : draft\.trim\(\) === "" \? \(/);
});

test("(e) the Record screen gains one button in the top bar and mounts the panel behind the flag", () => {
  // The flag is a switch: either value is valid, as long as the key exists.
  assert.match(flags, /recordScript:\s*(true|false),/);
  assert.match(
    record,
    /<View style=\{styles\.topBarActions\}>\s*\{featureFlags\.recordScript && \(/,
  );
  assert.match(record, /testID="record-script-open"/);
  assert.match(
    record,
    /\{featureFlags\.recordScript && \(\s*<RecordScriptSheet[\s\S]*?onDone=\{handleStopRecording\}/,
  );
});

test("(f) on Android and iOS the sheet is lifted above the on-screen keyboard", () => {
  // Found on the emulator: the modal window does not shrink when the keyboard
  // opens, so without this the text box sits under the keyboard. Web has no
  // keyboard events (react-native-web ships no Keyboard module).
  assert.match(sheet, /if \(Platform\.OS === "web"\) return;/);
  assert.match(sheet, /Keyboard\.addListener\("keyboardDidShow"/);
  assert.match(sheet, /marginBottom: keyboardHeight/);
});

test("(g) hiding the panel never ends the recording", () => {
  // Every close path other than the panel's own Done calls the collapse
  // handler; Done is the only caller of onDone.
  assert.match(sheet, /<Modal[^>]*onRequestClose=\{handleCollapse\}>/);
  assert.match(
    sheet,
    /testID="record-script-backdrop"[\s\S]{0,80}onPress=\{handleCollapse\}|onPress=\{handleCollapse\}[\s\S]{0,200}testID="record-script-backdrop"/,
  );
  assert.match(
    sheet,
    /onPress=\{handleCollapse\}[\s\S]{0,260}testID="record-script-collapse"/,
  );
  const doneCalls = sheet.match(/onDone\(\)/g) ?? [];
  assert.equal(doneCalls.length, 1);
  assert.match(sheet, /const handleDone = \(\) => \{[\s\S]*?onDone\(\);/);
  assert.match(record, /if \(shouldCloseScriptPanel\(state\)\) setScriptVisible\(false\);/);
  assert.match(record, /onCollapse=\{\(\) => setScriptVisible\(false\)\}/);
});

test("(h) typed text survives every close, and the panel keeps the reading place", () => {
  // One effect covers the hide button, the backdrop, the back gesture and the
  // automatic close; it stores the draft and returns to reading mode.
  assert.match(
    sheet,
    /useEffect\(\(\) => \{\s*if \(visible\) return;\s*\/\/[^\n]*\n\s*setConfirmClear\(false\);\s*if \(!edit\) return;\s*onSave\(draft\);\s*setEdit\(false\);/,
  );
  // The text box stops at the stored limit instead of accepting text that is
  // later cut.
  assert.match(sheet, /maxLength=\{MAX_RECORD_SCRIPT_LENGTH\}/);
  // Hide, then open again: back to the same line.
  assert.match(sheet, /scrollOffset\.current = e\.nativeEvent\.contentOffset\.y/);
  assert.match(sheet, /scrollRef\.current\?\.scrollTo\(\{ y: scrollOffset\.current, animated: false \}\)/);
});
