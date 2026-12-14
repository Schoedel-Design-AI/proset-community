// Source-contract test: the default title of an export is descriptive, never
// the brand name. Order of preference, the same one the downloaded file name
// uses ("<recording title> - <conversion label>"):
//   recording title -> conversion label -> "Untitled".
// The modals first try a title taken from the content itself.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "../..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");

const BRAND_AS_TITLE = /\|\|\s*"Proset[^"]*"/;

test("export fallbacks never name the product", () => {
  for (const file of [
    "app/recording/[id].tsx",
    "components/NangoExportModal.tsx",
    "components/GoogleDeliverModal.tsx",
  ]) {
    const source = read(file);
    const offending = source
      .split("\n")
      .filter((line) => BRAND_AS_TITLE.test(line) && !line.trim().startsWith("//"));
    assert.deepEqual(offending, [], `${file} uses the product name as a default title`);
  }
});

test("an export falls back to the conversion label before the generic word", () => {
  const source = read("app/recording/[id].tsx");
  const expected = 'fallbackTitle={recording?.title || selectedConversion?.label || ""}';
  assert.equal(source.split(expected).length - 1, 2, "both export modals must receive the same fallback chain");
  for (const file of ["components/NangoExportModal.tsx", "components/GoogleDeliverModal.tsx"]) {
    assert.ok(read(file).includes('return fallback || "Untitled";'), `${file} must end on the generic word`);
  }
});
