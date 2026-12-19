'use strict';

const test = require('node:test');
const assert = require('node:assert');
const { createServer } = require('./server');
const { Store } = require('./store');

async function startServer(storeOptions = {}) {
  const store = new Store({ ttlSeconds: 0, ...storeOptions });
  const server = createServer({ store });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { server, store, base: `http://127.0.0.1:${server.address().port}` };
}

function stop(server) {
  return new Promise((resolve) => server.close(resolve));
}

test('POST /shorten creates a link and GET /{code} redirects', async () => {
  const { server, base } = await startServer();
  try {
    const res = await fetch(`${base}/shorten`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'https://example.com/very/long/path' }),
    });
    assert.equal(res.status, 201);
    const body = await res.json();
    assert.match(body.code, /^[A-Za-z0-9]{7}$/);
    assert.equal(body.longUrl, 'https://example.com/very/long/path');
    assert.equal(body.shortUrl, `${base}/${body.code}`);

    const redirect = await fetch(`${base}/${body.code}`, { redirect: 'manual' });
    assert.equal(redirect.status, 302);
    assert.equal(redirect.headers.get('location'), 'https://example.com/very/long/path');
  } finally {
    await stop(server);
  }
});

test('redirect increments clicks and stats does not', async () => {
  const { server, base } = await startServer();
  try {
    const { code } = await (
      await fetch(`${base}/shorten`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: 'https://example.com/a' }),
      })
    ).json();

    await fetch(`${base}/${code}`, { redirect: 'manual' });
    await fetch(`${base}/${code}`, { redirect: 'manual' });
    await fetch(`${base}/${code}/stats`);

    const stats = await (await fetch(`${base}/${code}/stats`)).json();
    assert.equal(stats.clicks, 2);
    assert.equal(stats.longUrl, 'https://example.com/a');
  } finally {
    await stop(server);
  }
});

test('unknown code returns 404', async () => {
  const { server, base } = await startServer();
  try {
    const res = await fetch(`${base}/zzzzzzz`, { redirect: 'manual' });
    assert.equal(res.status, 404);
    const body = await res.json();
    assert.ok(body.error);
  } finally {
    await stop(server);
  }
});

test('expired link returns 404 (fake clock)', async () => {
  let nowMs = 1_000_000;
  const { server, base } = await startServer({ now: () => nowMs });
  try {
    const { code } = await (
      await fetch(`${base}/shorten`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: 'https://example.com/tmp', ttlSeconds: 60 }),
      })
    ).json();

    assert.equal((await fetch(`${base}/${code}`, { redirect: 'manual' })).status, 302);

    nowMs += 61_000; // advance past the TTL
    assert.equal((await fetch(`${base}/${code}`, { redirect: 'manual' })).status, 404);
  } finally {
    await stop(server);
  }
});

test('invalid url returns 400', async () => {
  const { server, base } = await startServer();
  try {
    const res = await fetch(`${base}/shorten`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'ftp://not-allowed' }),
    });
    assert.equal(res.status, 400);
  } finally {
    await stop(server);
  }
});

test('custom code works and conflicts return 409', async () => {
  const { server, base } = await startServer();
  try {
    const res = await fetch(`${base}/shorten`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'https://example.com/1', customCode: 'my-link' }),
    });
    assert.equal(res.status, 201);

    const conflict = await fetch(`${base}/shorten`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: 'https://example.com/2', customCode: 'my-link' }),
    });
    assert.equal(conflict.status, 409);
  } finally {
    await stop(server);
  }
});

test('DELETE removes the link', async () => {
  const { server, base } = await startServer();
  try {
    const { code } = await (
      await fetch(`${base}/shorten`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: 'https://example.com/del' }),
      })
    ).json();

    const del = await fetch(`${base}/${code}`, { method: 'DELETE' });
    assert.equal(del.status, 204);

    assert.equal((await fetch(`${base}/${code}`, { redirect: 'manual' })).status, 404);
  } finally {
    await stop(server);
  }
});

test('malformed JSON body returns 400', async () => {
  const { server, base } = await startServer();
  try {
    const res = await fetch(`${base}/shorten`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{not json',
    });
    assert.equal(res.status, 400);
  } finally {
    await stop(server);
  }
});

test('health endpoint returns ok', async () => {
  const { server, base } = await startServer();
  try {
    const res = await fetch(`${base}/health`);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { status: 'ok' });
  } finally {
    await stop(server);
  }
});