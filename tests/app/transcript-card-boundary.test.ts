import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();

function readTranscriptCard(relativePath: string): string {
  const source = readFileSync(join(root, relativePath), "utf8");
  const match = source.match(/transcriptCard:\s*\{([\s\S]*?)\n\s*\},/);
  assert.ok(match, `${relativePath} should define transcriptCard styles`);
  return match[1];
}

// Barry, 2026-11-21 (design): transcript cards carry ONLY the
// `Colors.conversionCard` background — the old 1px inner border was removed
// entirely, along with its hairline color. This test must match the shipped
// design: background present, and no border a user can see.
// The main copy (2026-12-08, inline autosaving transcript editor) keeps a
// 1px line whose color is "transparent" so the editor's own outline stays
// aligned; it draws nothing, so it does not break this rule. The two copies
// also differ on purpose in corner radius (main 12, CE 0), which is not
// pinned here.
test("recording transcript cards render borderless on the card background", () => {
  for (const relativePath of [
    "app/recording/[id].tsx",
    "scripts/ce-export/overrides/app/recording/[id].tsx",
  ]) {
    const styles = readTranscriptCard(relativePath);
    assert.match(styles, /backgroundColor:\s*Colors\.conversionCard,/);
    if (/borderWidth|borderColor/.test(styles)) {
      assert.match(styles, /borderColor:\s*"transparent",/);
      assert.doesNotMatch(styles, /borderColor:\s*Colors\./);
    }
  }
});
