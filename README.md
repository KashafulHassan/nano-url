nano-url — URL Shortener

A minimal URL shortener built with zero dependencies (Node.js built-ins only): create short links, redirect visits, track clicks, use custom aliases, and set link expiry (TTL).

Companion document: see the System Design Document for requirements, scaling, caching, failure handling, and trade-off justifications.

Quick start

Requires Node.js 18+ (for fetch in tests).

node server.js            # starts on http://localhost:3000
npm test                  # runs the test suite
PORT=8080 node server.js  # custom port

API

Create a short link

curl -s -X POST http://localhost:3000/shorten \
  -H 'Content-Type: application/json' \
  -d '{"url": "https://example.com/very/long/path"}'
# -> 201 {"code":"aB3xK9z","shortUrl":"http://localhost:3000/aB3xK9z",...}

Options: customCode (4–32 chars, letters/digits/-/_) and ttlSeconds (1 to 1 year; default 30 days).

Redirect

Open http://localhost:3000/{code} in a browser → HTTP 302 to the original URL, click count +1.

Stats, delete, health

curl -s http://localhost:3000/{code}/stats   # clicks, createdAt, expiresAt
curl -s -X DELETE http://localhost:3000/{code}   # 204, link removed
curl -s http://localhost:3000/health

Project layout

.
├── server.js          HTTP API and routing (no framework)
├── store.js           In-memory link store: code generation, TTL, eviction
├── server.test.js     Test suite (node:test)
├── package.json
└── README.md

Design notes





In-memory store: simple and fast, but links are lost on restart. The Store class interface (shorten/get/delete) is the seam for swapping in Redis or DynamoDB without touching route code.



302 over 301: keeps browsers checking back, so analytics and deletion work.



Lazy TTL expiry: expired links are purged on access; no background sweeper needed.



7-char base62 random codes: ~3.5 × 10¹² combinations, collision retries bounded at 5.

Full rationale in the System Design Document (§9 Trade-offs).

Tests

npm test

Covers: create + redirect, click counting vs stats, 404 for unknown links, TTL expiry with an injected fake clock, invalid URL (400), custom-code conflict (409), delete, malformed JSON (400), and health check.