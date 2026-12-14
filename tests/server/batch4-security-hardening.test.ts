import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import test from "node:test";

const read = (path: string) => readFile(resolve(process.cwd(), path), "utf8");

test("developer-api /api/v1 aiRateLimiter gates localhost skip on non-production and uses forwardedClientIp", async () => {
  const src = await read("server/modules/developer-api/router.ts");
  assert.match(src, /ipKeyGenerator\(forwardedClientIp\(req\)\)/);
  assert.match(src, /process\.env\.NODE_ENV !== "production" && \(req\.hostname === "localhost" \|\| req\.hostname === "127\.0\.0\.1"\)/);
});

test("expensive AI/media routes and /mcp are rate-limited, authRouter JSON is capped at 1mb, and 500s hide raw error.message", async () => {
  const src = await read("server/index.ts");
  for (const mount of [
    'app.use("/api/convert", aiLimiter)',
    'app.use("/api/convert-audio", aiLimiter)',
    'app.use("/api/slide-deck", aiLimiter)',
    'app.use("/api/music/generate", aiLimiter)',
    'app.use("/api/recordings/from-media", aiLimiter)',
    'app.use("/mcp", mcpLimiter)',
  ]) {
    assert.ok(src.includes(mount), `Missing rate-limiter mount in server/index.ts: ${mount}`);
  }
  assert.match(src, /authRouter\.use\(express\.json\(\{\s*limit:\s*"1mb"\s*\}\)\)/);
  assert.doesNotMatch(src, /authRouter\.use\(express\.json\(\{\s*limit:\s*"50mb"\s*\}\)\)/);
  assert.match(src, /const message = status >= 500\s*\?\s*"Internal Server Error"/);
});

test("static /assets handler and local object storage enforce strict path-separator containment", async () => {
  const [indexSrc, objSrc] = await Promise.all([
    read("server/index.ts"),
    read("server/object-storage.ts"),
  ]);
  assert.match(indexSrc, /assetPath\.startsWith\(webBuildAssetsDir \+ path\.sep\)/);
  assert.match(objSrc, /resolvedLower\.startsWith\(rootLower \+ path\.sep\)/);
});

test("bucket routes force Content-Disposition: attachment + nosniff for unsafe MIME types", async () => {
  const src = await read("server/bucket-routes.ts");
  assert.match(src, /SAFE_INLINE_MIMES/);
  assert.match(src, /X-Content-Type-Options",\s*"nosniff"/);
  assert.match(src, /allowInline \? "inline" : "attachment"/);
  assert.match(src, /allowInline \? normalizedMime : "application\/octet-stream"/);
});

test("support in-memory rate-limit map prunes expired entries and keys on IPv6-safe IP", async () => {
  const indexSrc = await read("server/index.ts");
  assert.match(indexSrc, /const rateKey = ipv6SafeLimiterKey\(req\);/);
  assert.match(indexSrc, /if \(supportRateBuckets\.size > 500\)/);
});
