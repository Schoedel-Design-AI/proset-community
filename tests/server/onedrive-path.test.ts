import assert from "node:assert/strict";
import test from "node:test";

import { encodeOneDrivePath } from "../../server/onedrive-path";

test("encodeOneDrivePath keeps path separators and encodes each segment", () => {
  assert.equal(
    encodeOneDrivePath("Proset/2026-12/Morning Notes 10-30/notes.md"),
    "Proset/2026-12/Morning%20Notes%2010-30/notes.md",
  );
});

test("encodeOneDrivePath does not encode slashes as %2F", () => {
  const encoded = encodeOneDrivePath("Proset/2026-12/file.md");
  assert.ok(!encoded.includes("%2F"), "path separators must stay slashes");
  assert.equal(encoded.split("/").length, 3);
});

test("encodeOneDrivePath trims leading/trailing/duplicate separators", () => {
  assert.equal(encodeOneDrivePath("/Proset//2026-12/"), "Proset/2026-12");
});

test("encodeOneDrivePath encodes reserved characters per segment", () => {
  assert.equal(
    encodeOneDrivePath("Proset/A & B/100% #1.md"),
    "Proset/A%20%26%20B/100%25%20%231.md",
  );
});

test("encodeOneDrivePath handles non-ASCII titles", () => {
  assert.equal(encodeOneDrivePath("Proset/Año Nuevo/nota.md"), "Proset/A%C3%B1o%20Nuevo/nota.md");
});
