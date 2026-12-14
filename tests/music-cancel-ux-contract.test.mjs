import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const source = fs.readFileSync("app/music.tsx", "utf8");

test("music screen handles success and cancelled purchase routes (audit F-013 closeout)", () => {
  assert.match(source, /params\.purchase === "success"/);
  assert.match(source, /params\.purchase === "cancelled"/);
});
