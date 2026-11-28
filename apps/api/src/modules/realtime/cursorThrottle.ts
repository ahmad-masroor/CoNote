/**
 * Enforces a minimum interval between high-frequency cursor events per (socket, page).
 */
export class CursorThrottle {
  private readonly lastAllowedAt = new Map<string, number>();
  private readonly minIntervalMs: number;
  private readonly nowFn: () => number;

  constructor(options?: { minIntervalMs?: number; now?: () => number }) {
    this.minIntervalMs = options?.minIntervalMs ?? 50;
    this.nowFn = options?.now ?? (() => Date.now());
  }

  shouldAllow(socketId: string, pageId: string): boolean {
    const key = `${socketId}:${pageId}`;
    const now = this.nowFn();
    const prev = this.lastAllowedAt.get(key);
    if (prev !== undefined && now - prev < this.minIntervalMs) {
      return false;
    }
    this.lastAllowedAt.set(key, now);
    return true;
  }

  clearSocket(socketId: string): void {
    const prefix = `${socketId}:`;
    for (const key of this.lastAllowedAt.keys()) {
      if (key.startsWith(prefix)) {
        this.lastAllowedAt.delete(key);
      }
    }
  }

  clear(): void {
    this.lastAllowedAt.clear();
  }
}

/**
 * Per-socket fixed-window event rate limiter to protect against socket flooding.
 */
export class SocketEventRateLimiter {
  private readonly buckets = new Map<string, { count: number; resetAt: number }>();
  private readonly maxEvents: number;
  private readonly windowMs: number;
  private readonly nowFn: () => number;

  constructor(options?: { maxEvents?: number; windowMs?: number; now?: () => number }) {
    this.maxEvents = options?.maxEvents ?? 120;
    this.windowMs = options?.windowMs ?? 10_000;
    this.nowFn = options?.now ?? (() => Date.now());
  }

  consume(socketId: string): boolean {
    const now = this.nowFn();
    const bucket = this.buckets.get(socketId);

    if (!bucket || bucket.resetAt <= now) {
      this.buckets.set(socketId, { count: 1, resetAt: now + this.windowMs });
      return true;
    }

    if (bucket.count >= this.maxEvents) {
      return false;
    }

    bucket.count += 1;
    return true;
  }

  clearSocket(socketId: string): void {
    this.buckets.delete(socketId);
  }

  clear(): void {
    this.buckets.clear();
  }
}
