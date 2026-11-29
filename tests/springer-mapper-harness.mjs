/**
 * Offline harness: imports the TS mapper for the node --test run without a
 * bundler. tsx transpiles on import; keeps the Springer mapper unit test
 * runnable offline (no API key, no network — pure function).
 */
export const { springerDocsToSources } = await import(
  new URL("../server/research-sources.ts", import.meta.url)
);
