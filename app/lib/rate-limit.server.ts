// In-memory sliding-window limiter. Per-process only: fine for a single
// instance; move to the DB if the app is scaled horizontally.
const hits = new Map<string, number[]>();
let lastSweep = Date.now();

export function rateLimit(key: string, limit = 5, windowMs = 10 * 60_000): boolean {
  const now = Date.now();
  if (now - lastSweep > windowMs) {
    for (const [k, ts] of hits) {
      if (ts.every((t) => now - t > windowMs)) hits.delete(k);
    }
    lastSweep = now;
  }
  const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  if (recent.length >= limit) {
    hits.set(key, recent);
    return false;
  }
  recent.push(now);
  hits.set(key, recent);
  return true;
}
