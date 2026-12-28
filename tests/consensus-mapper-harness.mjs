/**
 * Offline harness: imports the Consensus TS mapper for the node --test run
 * without a bundler. tsx transpiles on import; keeps the mapper unit test
 * runnable offline (no API key, no network — pure function).
 */
export const { consensusItemsToSources } = await import(
  new URL("../server/research-sources.ts", import.meta.url)
);
