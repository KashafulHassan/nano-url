'use strict';

const http = require('node:http');
const { URL } = require('node:url');
const { Store } = require('./store');

const MAX_BODY_BYTES = 10 * 1024; // 10 KB

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(Object.assign(new Error('request body too large'), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(Object.assign(new Error('invalid JSON body'), { statusCode: 400 }));
      }
    });
    req.on('error', reject);
  });
}

function send(res, status, body, headers = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json', ...headers });
  res.end(body === undefined ? null : JSON.stringify(body));
}

function createServer(options = {}) {
  const store = options.store || new Store();

  const server = http.createServer(async (req, res) => {
    try {
      const parsed = new URL(req.url, 'http://localhost');
      const parts = parsed.pathname.split('/').filter(Boolean);

      if (req.method === 'GET' && parsed.pathname === '/health') {
        return send(res, 200, { status: 'ok' });
      }

      if (req.method === 'POST' && parsed.pathname === '/shorten') {
        const body = await readJsonBody(req);
        try {
          const record = store.shorten(body.url, {
            customCode: body.customCode,
            ttlSeconds: body.ttlSeconds,
          });
          return send(res, 201, {
            code: record.code,
            shortUrl: `http://${req.headers.host}/${record.code}`,
            longUrl: record.url,
            expiresAt: record.expiresAt,
          });
        } catch (err) {
          if (err && err.statusCode) return send(res, err.statusCode, { error: err.message });
          throw err;
        }
      }

      // /{code} and /{code}/stats
      if (parts.length === 1 || (parts.length === 2 && parts[1] === 'stats')) {
        const code = parts[0];
        const isRedirect = req.method === 'GET' && parts.length === 1;
        const record = store.get(code, { touch: isRedirect });
        if (!record) return send(res, 404, { error: 'short link not found or expired' });

        if (parts.length === 2) {
          if (req.method !== 'GET') return send(res, 405, { error: 'method not allowed' });
          return send(res, 200, {
            code,
            longUrl: record.url,
            clicks: record.clicks,
            createdAt: record.createdAt,
            expiresAt: record.expiresAt,
          });
        }

        if (req.method === 'GET') {
          return send(res, 302, undefined, { Location: record.url });
        }
        if (req.method === 'DELETE') {
          store.delete(code);
          return send(res, 204);
        }
        return send(res, 405, { error: 'method not allowed' });
      }

      return send(res, 404, { error: 'not found' });
    } catch (err) {
      const status = err && err.statusCode ? err.statusCode : 500;
      const message = err && err.message ? err.message : 'internal error';
      return send(res, status, { error: message });
    }
  });

  server.store = store;
  return server;
}

module.exports = { createServer };

if (require.main === module) {
  const port = Number(process.env.PORT || 3000);
  createServer().listen(port, () => {
    console.log(`url-shortener listening on http://localhost:${port}`);
  });
}