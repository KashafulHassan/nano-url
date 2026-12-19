'use strict';

// In-memory link store for the URL shortener.
// Injectable clock and randomness make TTL and collisions deterministic in tests.

const ALPHABET = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
const MAX_URL_LENGTH = 2048;
const DEFAULT_TTL_SECONDS = 30 * 24 * 60 * 60; // 30 days
const MAX_TTL_SECONDS = 365 * 24 * 60 * 60; // 1 year

function httpError(statusCode, message) {
  return Object.assign(new Error(message), { statusCode });
}

class Store {
  constructor({
    codeLength = 7,
    ttlSeconds = DEFAULT_TTL_SECONDS,
    maxKeys = 1_000_000,
    random = Math.random,
    now = () => Date.now(),
  } = {}) {
    this.codeLength = codeLength;
    this.ttlSeconds = ttlSeconds;
    this.maxKeys = maxKeys;
    this.random = random;
    this.now = now;
    // insertion-ordered Map: first key is the oldest, for eviction
    this.urls = new Map();
  }

  shorten(longUrl, { customCode, ttlSeconds } = {}) {
    if (
      typeof longUrl !== 'string' ||
      !/^https?:\/\//i.test(longUrl) ||
      longUrl.length > MAX_URL_LENGTH
    ) {
      throw httpError(400, 'url must be an http(s) URL of at most 2048 characters');
    }

    const nowMs = this.now();
    const expiresAt = this.resolveExpiry(ttlSeconds, nowMs);

    if (customCode !== undefined && customCode !== null) {
      if (typeof customCode !== 'string' || !/^[A-Za-z0-9_-]{4,32}$/.test(customCode)) {
        throw httpError(400, 'customCode must be 4-32 letters, digits, "-" or "_"');
      }
      if (this.urls.has(customCode)) {
        throw httpError(409, 'custom code already taken');
      }
      return this.put(customCode, longUrl, nowMs, expiresAt);
    }

    for (let attempt = 0; attempt < 5; attempt++) {
      const code = this.randomCode();
      if (!this.urls.has(code)) {
        return this.put(code, longUrl, nowMs, expiresAt);
      }
    }
    throw httpError(503, 'could not allocate a unique code, please retry');
  }

  resolveExpiry(ttlSeconds, nowMs) {
    if (ttlSeconds === undefined || ttlSeconds === null) {
      return this.ttlSeconds > 0 ? nowMs + this.ttlSeconds * 1000 : null;
    }
    if (
      typeof ttlSeconds !== 'number' ||
      !Number.isFinite(ttlSeconds) ||
      ttlSeconds <= 0 ||
      ttlSeconds > MAX_TTL_SECONDS
    ) {
      throw httpError(400, `ttlSeconds must be between 1 and ${MAX_TTL_SECONDS}`);
    }
    return nowMs + ttlSeconds * 1000;
  }

  put(code, url, createdAt, expiresAt) {
    if (this.urls.size >= this.maxKeys) {
      this.evictOldest();
    }
    this.urls.set(code, { url, createdAt, expiresAt, clicks: 0 });
    return { code, url, createdAt, expiresAt, clicks: 0 };
  }

  randomCode() {
    let code = '';
    for (let i = 0; i < this.codeLength; i++) {
      code += ALPHABET[Math.floor(this.random() * ALPHABET.length)];
    }
    return code;
  }

  get(code, { touch = false } = {}) {
    const entry = this.urls.get(code);
    if (!entry) return null;
    const nowMs = this.now();
    if (entry.expiresAt !== null && nowMs > entry.expiresAt) {
      this.urls.delete(code); // lazy expiry
      return null;
    }
    if (touch) entry.clicks += 1;
    return {
      code,
      url: entry.url,
      createdAt: entry.createdAt,
      expiresAt: entry.expiresAt,
      clicks: entry.clicks,
    };
  }

  delete(code) {
    this.urls.delete(code);
  }

  evictOldest() {
    const oldest = this.urls.keys().next().value;
    if (oldest !== undefined) this.urls.delete(oldest);
  }

  get size() {
    return this.urls.size;
  }
}

module.exports = { Store, ALPHABET };