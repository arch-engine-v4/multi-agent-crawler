// src/rate-limiter.js — Token-bucket rate limiter per domain
// Designed by: Crawler Agent
//
// Implements politeness controls to avoid overwhelming target servers.
// Each domain gets an independent token bucket that refills at a
// configurable rate. Callers must acquire a token before making an
// HTTP request; if no tokens are available, they wait.
//
// This is one of three back-pressure mechanisms:
// 1. Per-domain rate limiter (this module)
// 2. Max queue depth (crawler.js)
// 3. Worker pool concurrency cap (crawler.js)

/**
 * Per-domain rate limiter using the token bucket algorithm.
 */
export class RateLimiter {
  /**
   * @param {number} tokensPerSecond - Rate of token refill per domain
   * @param {number} maxBurst - Maximum tokens that can accumulate (burst capacity)
   */
  constructor(tokensPerSecond = 2, maxBurst = 5) {
    this.tokensPerSecond = tokensPerSecond;
    this.maxBurst = maxBurst;
    /** @type {Map<string, {tokens: number, lastRefill: number, waiters: Function[]}>} */
    this.buckets = new Map();
    this._paused = false;
    this._pauseWaiters = [];
  }

  /**
   * Acquire a token for the given domain.
   * Resolves immediately if a token is available, otherwise waits.
   *
   * @param {string} domain
   * @returns {Promise<void>}
   */
  async acquire(domain) {
    if (this._paused) {
      await new Promise(resolve => {
        this._pauseWaiters.push(resolve);
      });
    }

    const bucket = this._getBucket(domain);
    this._refill(bucket);

    if (bucket.tokens >= 1) {
      bucket.tokens -= 1;
      return;
    }

    // Wait for a token to become available
    return new Promise(resolve => {
      bucket.waiters.push(resolve);
      this._scheduleRefill(domain);
    });
  }

  /**
   * Pause all rate limiting (blocks acquire calls)
   */
  pause() {
    this._paused = true;
  }

  /**
   * Resume rate limiting (unblocks waiting acquire calls)
   */
  resume() {
    this._paused = false;
    if (this._pauseWaiters.length > 0) {
      this._pauseWaiters.forEach(fn => fn());
      this._pauseWaiters = [];
    }
  }

  /**
   * Get current stats for monitoring
   */
  getStats() {
    const stats = {};
    for (const [domain, bucket] of this.buckets) {
      this._refill(bucket);
      stats[domain] = {
        availableTokens: Math.floor(bucket.tokens),
        waitingRequests: bucket.waiters.length,
        tokensPerSecond: this.tokensPerSecond,
      };
    }
    return stats;
  }

  /** Get the total number of waiting requests across all domains */
  getTotalWaiters() {
    let total = 0;
    for (const [, bucket] of this.buckets) {
      total += bucket.waiters.length;
    }
    return total;
  }

  /** Get or create a bucket for a domain */
  _getBucket(domain) {
    if (!this.buckets.has(domain)) {
      this.buckets.set(domain, {
        tokens: this.maxBurst,
        lastRefill: Date.now(),
        waiters: [],
      });
    }
    return this.buckets.get(domain);
  }

  /** Refill tokens based on elapsed time */
  _refill(bucket) {
    const now = Date.now();
    const elapsed = (now - bucket.lastRefill) / 1000;
    bucket.tokens = Math.min(this.maxBurst, bucket.tokens + elapsed * this.tokensPerSecond);
    bucket.lastRefill = now;
  }

  /** Schedule a timer to refill and notify waiters */
  _scheduleRefill(domain) {
    const bucket = this._getBucket(domain);
    const waitMs = (1 / this.tokensPerSecond) * 1000;

    setTimeout(() => {
      this._refill(bucket);
      while (bucket.tokens >= 1 && bucket.waiters.length > 0) {
        bucket.tokens -= 1;
        const waiter = bucket.waiters.shift();
        waiter();
      }
      // If still waiters, schedule again
      if (bucket.waiters.length > 0) {
        this._scheduleRefill(domain);
      }
    }, waitMs);
  }
}
