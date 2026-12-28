#!/usr/bin/env python3
"""Gate the CE export on its own test suite.

The community edition ships most of main's test suite, so the export is the one
place where "the tests in the public repo pass" can actually be checked before
anything is published. Before this gate existed, main and the CE drifted for
weeks while the CE's own CI never ran on an exporter push, and nothing noticed.

Policy, deliberately narrow:

  * A test that fails in the CE AND fails identically on main is main-side debt,
    not CE drift. It is recorded in known-failing-tests.txt and does not block
    the export.
  * A test that fails in the CE for a reason the CE's own design creates (no
    plan tiers, no super admin, no promo grants, no hosted billing, no
    scripts/ce-export tree) is recorded there too, with the reason on the line.
  * Anything else is a NEW failure and fails the export.
  * A baselined entry that starts passing fails the export as well: the list is
    a debt register, and stale entries hide the fact that it shrank.

Usage: run-ce-tests.py <ce-dir> [--update]

  --update rewrites known-failing-tests.txt from this run's results, keeping the
  existing "#" comment block intact.
"""
from __future__ import annotations

import re
import subprocess
import sys
from pathlib import Path

BASELINE_NAME = "known-failing-tests.txt"
GLOBS = ("tests/lib/*.test.ts", "tests/server/*.test.ts", "tests/server/*.test.mjs")
_HERE = Path(__file__).resolve().parent
# In main the gate lives in scripts/ce-export/; the CE ships a copy next to its
# published baseline in scripts/. Resolve whichever exists so both run identically.
BASELINE_PATH = _HERE / BASELINE_NAME
if not BASELINE_PATH.is_file() and (_HERE.parent / BASELINE_NAME).is_file():
    BASELINE_PATH = _HERE.parent / BASELINE_NAME

# Failures the CE inherits from main. Keep in sync with main's own state.
MAIN_SHARED = {
    "tests/server/ai-functions-cms.test.ts",
    "tests/server/cms-sync-webhook.test.ts",
    "tests/server/conversion-model-routing.test.ts",
    "tests/server/processing-animation-ui.test.ts",
    "tests/server/thought-thread-api.test.ts",
}

REASONS = {
    "tests/lib/conversion-availability.test.ts":
        "the CE ships no Saint Pack and has no super-admin surface; the CE test override states the CE contract",
    "tests/lib/native-routes.test.ts":
        "the CE registers fewer native screens than main; the route-table parity assertion compares against main's list",
    "tests/server/ai-customization-prompts.test.ts":
        "CE narrows the client module list on purpose (no bibliography / research_questions, no Saint Pack)",
    "tests/server/module-conversion-types-sync.test.ts":
        "same narrowing, plus the CE-mirror check reads scripts/ce-export which the CE does not ship",
    "tests/server/thought-thread-usage-route.test.ts":
        "the CE RevenueCat stub grants cloud-sync to every account by design, so the 403 cloud-sync gate never fires",
    "tests/server/token-usage.test.ts":
        "the CE resolves every account to the pro tier (no plan tiers), so a free-tier allowance assertion cannot hold",
}


def glob_files(ce_dir: Path) -> list[str]:
    files: list[str] = []
    for pattern in GLOBS:
        files.extend(sorted(str(p.relative_to(ce_dir)) for p in ce_dir.glob(pattern)))
    return files


def run_suite(ce_dir: Path, files: list[str]) -> tuple[int, str]:
    proc = subprocess.run(
        ["node", "--import", "tsx", "--test", "--test-reporter=tap", *files],
        cwd=ce_dir, capture_output=True, text=True,
    )
    return proc.returncode, proc.stdout + proc.stderr


def parse_failures(output: str, ce_dir: Path) -> set[str]:
    """Return {'<file> :: <test name>'} for every failing test."""
    failures: set[str] = set()
    blocks = re.split(r"\n\s*not ok \d+ - ", output)[1:]
    prefix = str(ce_dir) + "/"
    for block in blocks:
        name = block.split("\n", 1)[0].strip()
        loc = re.search(r"location:\s*'([^']+)'", block)
        if not loc:
            continue
        path = loc.group(1).replace(prefix, "").split(":")[0]
        if not path.startswith("tests/"):
            continue
        failures.add(f"{path} :: {name}")
    return failures


def read_baseline() -> tuple[str, set[str]]:
    if not BASELINE_PATH.is_file():
        return "", set()
    comments, entries = [], []
    for line in BASELINE_PATH.read_text(encoding="utf-8").splitlines():
        if line.startswith("#") or not line.strip():
            comments.append(line)
        else:
            entries.append(line.strip())
    return "\n".join(comments), set(entries)


def reason_for(entry: str) -> str:
    path = entry.split(" :: ")[0]
    if path in MAIN_SHARED:
        return "fails on main too (main-side debt, not CE drift)"
    return REASONS.get(path, "known CE failure")


def main(argv: list[str]) -> int:
    if len(argv) < 2:
        print("usage: run-ce-tests.py <ce-dir> [--update]", file=sys.stderr)
        return 2
    ce_dir = Path(argv[1]).resolve()
    update = "--update" in argv
    files = glob_files(ce_dir)
    if not files:
        print("FAIL: no CE test files found — is <ce-dir> an assembled CE tree?", file=sys.stderr)
        return 1

    print(f"==> Running the CE test suite ({len(files)} files)")
    code, output = run_suite(ce_dir, files)
    failures = parse_failures(output, ce_dir)
    passed = re.search(r"^# pass (\d+)$", output, re.M)
    print(f"    {passed.group(1) if passed else '?'} passing, {len(failures)} failing")

    comments, baseline = read_baseline()

    if update:
        header = comments.rstrip() or "# CE known-failing tests — see run-ce-tests.py for the policy."
        body = "\n".join(sorted(failures))
        BASELINE_PATH.write_text(f"{header}\n\n{body}\n", encoding="utf-8")
        print(f"==> Baseline rewritten with {len(failures)} entries: {BASELINE_PATH}")
        return 0

    added = sorted(failures - baseline)
    fixed = sorted(baseline - failures)

    if added:
        print("\nFAIL: the CE suite has failures that are not in the known-failing baseline.", file=sys.stderr)
        for entry in added:
            print(f"  NEW  {entry}", file=sys.stderr)
        print(
            "\nEither fix the CE behaviour, or — if the CE's own design makes the test "
            "unsatisfiable — add it to known-failing-tests.txt WITH a reason. Adding it "
            "without a reason turns this register into a place where drift hides.",
            file=sys.stderr,
        )
    if fixed:
        print("\nFAIL: baselined failures now pass — the baseline is stale.", file=sys.stderr)
        for entry in fixed:
            print(f"  STALE  {entry}", file=sys.stderr)
        print(
            "\nDelete those entries (and, if the whole file is green, celebrate): a "
            "baseline that no longer matches reality stops being a signal.",
            file=sys.stderr,
        )

    if added or fixed:
        return 1

    print(f"==> CE test gate passed: {len(failures)} known failures, no new ones, none stale.")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
