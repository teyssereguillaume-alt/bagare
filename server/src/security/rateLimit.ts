/**
 * Seau à jetons : limite le nombre de messages par seconde avec une rafale maximale.
 */
export class TokenBucket {
  private tokens: number;
  private last: number;

  constructor(
    private readonly perSecond: number,
    private readonly burst: number,
    nowMs: number,
  ) {
    this.tokens = burst;
    this.last = nowMs;
  }

  take(nowMs: number, cost = 1): boolean {
    const elapsed = Math.max(0, nowMs - this.last) / 1000;
    this.last = nowMs;
    this.tokens = Math.min(this.burst, this.tokens + elapsed * this.perSecond);
    if (this.tokens >= cost) {
      this.tokens -= cost;
      return true;
    }
    return false;
  }
}

/** Ensemble de seaux nommés pour une connexion, avec comptage des abus. */
export class RateLimiter<K extends string> {
  private readonly buckets = new Map<K, TokenBucket>();
  private strikes = 0;
  private strikeWindowStart: number;

  constructor(
    private readonly limits: Record<K, { perSecond: number; burst: number }>,
    nowMs: number,
    private readonly maxStrikes = 200,
    private readonly windowMs = 10_000,
  ) {
    this.strikeWindowStart = nowMs;
  }

  allow(key: K, nowMs: number): boolean {
    let b = this.buckets.get(key);
    if (!b) {
      const l = this.limits[key];
      b = new TokenBucket(l.perSecond, l.burst, nowMs);
      this.buckets.set(key, b);
    }
    if (b.take(nowMs)) return true;
    if (nowMs - this.strikeWindowStart > this.windowMs) {
      this.strikeWindowStart = nowMs;
      this.strikes = 0;
    }
    this.strikes++;
    return false;
  }

  /** Vrai si la connexion abuse au point de devoir être fermée. */
  get abusive(): boolean {
    return this.strikes > this.maxStrikes;
  }
}
