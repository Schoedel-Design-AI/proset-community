// lib/wall-clock-duration.ts — pure function, no React imports, so it is
// unit-testable with a fake clock and safe to call during render.
export interface PauseSegment { startedMs: number; endedMs: number | null; }

export function computeElapsedSeconds(input: {
  startedAtMs: number;
  nowMs: number;
  pauseSegments?: PauseSegment[];
}): number {
  const { startedAtMs, nowMs, pauseSegments = [] } = input;
  if (!Number.isFinite(startedAtMs) || !Number.isFinite(nowMs)) return 0;
  let delta = Math.max(0, nowMs - startedAtMs);
  for (const segment of pauseSegments) {
    const end = segment.endedMs ?? nowMs;
    const overlapStart = Math.max(segment.startedMs, startedAtMs);
    const overlapEnd = Math.min(end, nowMs);
    if (overlapEnd > overlapStart) delta -= overlapEnd - overlapStart;
  }
  return Math.max(0, Math.floor(delta / 1000));
}
