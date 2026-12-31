import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { type AddressInfo, connect, type Socket } from 'node:net';
import type { Duplex } from 'node:stream';
import { after, before, describe, it } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { type StoryProxy, startProxy } from '../../../src/adapters/story-proxy.mts';

/** The backend's upgraded connections, which closing its server leaves open. */
const upgraded = new Set<Duplex>();

/** When the backend was asked for `/slow`. */
let slowSince = 0;

const answerAsked = async (
  req: IncomingMessage,
  res: ServerResponse,
  body: string,
): Promise<void> => {
  if (req.url === '/never') return;
  if (req.url === '/slow') {
    slowSince = performance.now();
    await sleep(300);
  }
  if (req.url === '/dies') {
    res.writeHead(200, { 'content-length': '100' });
    res.write('half of ');
    await sleep(50);
    res.destroy();
    return;
  }
  const { method, url: path } = req;
  const token = req.headers.authorization ?? null;
  res.writeHead(path === '/missing' ? 404 : 200, {
    'content-type': 'application/json',
    'x-backend': 'yes',
  });
  res.end(JSON.stringify({ method, path, body, token }));
};

/** A backend that says back what it was asked, and keeps an upgraded connection open. */
const backend = (): Server => {
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => void answerAsked(req, res, Buffer.concat(chunks).toString()));
  });
  server.on('upgrade', (req, socket, head) => {
    socket.write(
      `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nX-Path: ${req.url}\r\n\r\n`,
    );
    socket.write(head);
    upgraded.add(socket);
    socket.on('data', (data: Buffer) => socket.write(data));
    socket.on('error', () => {});
  });
  return server;
};

const ask = (port: number, operationName: string, path = '/graphql') =>
  fetch(`http://127.0.0.1:${port}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer t' },
    body: JSON.stringify({ operationName }),
  });

/** A connection asking to be upgraded, with what it has been sent so far and whether it is closed. */
const upgrade = (port: number, extra = '') => {
  const socket: Socket = connect(port, '127.0.0.1');
  const seen = { text: '', closed: false };
  socket.on('data', (data: Buffer) => (seen.text += data.toString()));
  socket.on('close', () => (seen.closed = true));
  socket.on('error', () => {});
  socket.write(
    `GET /graphqlws HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n${extra}`,
  );
  return { socket, seen };
};

const until = async (what: string, done: () => boolean): Promise<void> => {
  for (let tries = 0; tries < 200 && !done(); tries += 1) await sleep(10);
  assert.ok(done(), `never came: ${what}`);
};

describe('startProxy', () => {
  let upstream: Server;
  let proxy: StoryProxy;
  let port = 0;

  before(async () => {
    upstream = backend();
    await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve));
    proxy = startProxy(
      0,
      { host: '127.0.0.1', port: (upstream.address() as AddressInfo).port },
      (path) => (path === '/played/places' ? { status: 203, body: [{ id: 1 }] } : null),
    );
    port = await proxy.ready;
  });

  after(async () => {
    await proxy.close();
    upstream.closeAllConnections();
    await new Promise((resolve) => upstream.close(resolve));
  });

  it('passes a request and its answer through as they are', async () => {
    proxy.rules([]);
    const answer = await ask(port, 'me');
    assert.equal(answer.status, 200);
    assert.equal(answer.headers.get('x-backend'), 'yes');
    assert.deepEqual(await answer.json(), {
      method: 'POST',
      path: '/graphql',
      body: '{"operationName":"me"}',
      token: 'Bearer t',
    });
    assert.equal((await ask(port, 'me', '/missing')).status, 404);
    assert.equal((await fetch(`http://127.0.0.1:${port}/auth`)).status, 200);
  });

  it('answers itself for a server it plays, the query aside, also while the backend is down', async () => {
    proxy.rules([{ effect: 'refuse' }]);
    const answer = await fetch(`http://127.0.0.1:${port}/played/places?lat=1&lon=2`);
    assert.equal(answer.status, 203);
    assert.equal(answer.headers.get('content-type'), 'application/json');
    assert.deepEqual(await answer.json(), [{ id: 1 }]);
    proxy.rules([]);
    assert.equal((await ask(port, 'me', '/played/other')).status, 200);
  });

  it('refuses every request while the backend is down, and answers again after', async () => {
    proxy.rules([{ effect: 'refuse' }]);
    await assert.rejects(ask(port, 'me'), /fetch failed/);
    await assert.rejects(fetch(`http://127.0.0.1:${port}/auth`), /fetch failed/);
    proxy.rules([]);
    assert.equal((await ask(port, 'me')).status, 200);
  });

  it('refuses only the operations a rule names', async () => {
    proxy.rules([{ operations: ['currencyList'], effect: 'refuse' }]);
    await assert.rejects(ask(port, 'currencyList'), /fetch failed/);
    assert.equal((await ask(port, 'me')).status, 200);
  });

  it('answers an operation itself with what a rule holds, the backend never asked', async () => {
    const refusal = { data: { userTotpDelete: { errors: [{ code: 'NO' }], me: null } } };
    proxy.rules([{ operations: ['userTotpDelete'], effect: 'answer', answer: refusal }]);
    const answer = await ask(port, 'userTotpDelete');
    assert.equal(answer.status, 200);
    assert.equal(answer.headers.get('content-type'), 'application/json');
    assert.equal(answer.headers.get('x-backend'), null);
    assert.deepEqual(await answer.json(), refusal);
    assert.equal((await ask(port, 'me')).headers.get('x-backend'), 'yes');
    proxy.rules([]);
    assert.equal((await ask(port, 'userTotpDelete')).headers.get('x-backend'), 'yes');
  });

  it('holds a request without an answer, and lets go of it when the rules change', async () => {
    proxy.rules([{ operations: ['onChainAddressCreate'], effect: 'hold' }]);
    let settled = false;
    const held = ask(port, 'onChainAddressCreate').then(
      () => 'answered',
      () => 'closed',
    );
    void held.finally(() => (settled = true));
    assert.equal((await ask(port, 'me')).status, 200);
    await sleep(200);
    assert.equal(settled, false);
    proxy.rules([]);
    assert.equal(await held, 'closed');
  });

  it('carries an upgraded connection both ways, with what came along with the request', async () => {
    proxy.rules([{ operations: ['me'], effect: 'refuse' }]);
    const { socket, seen } = upgrade(port, 'early');
    await until(
      'the backend taking the upgrade',
      () => seen.text.includes('X-Path: /graphqlws') && seen.text.endsWith('early'),
    );
    socket.write('ping');
    await until('what was sent, said back', () => seen.text.endsWith('ping'));
    socket.destroy();
    await until('the connection ending', () => seen.closed);
  });

  it('cuts live connections when the backend goes down, and takes no new one', async () => {
    proxy.rules([]);
    const live = upgrade(port);
    await until('the upgrade', () => live.seen.text.includes('101'));
    proxy.rules([{ effect: 'refuse' }]);
    await until('the live connection cut', () => live.seen.closed);
    const late = upgrade(port);
    await until('the new connection refused', () => late.seen.closed);
    assert.equal(late.seen.text, '');
    proxy.rules([]);
  });

  it('is quiet once no request is on its way and none has been for a while', async () => {
    proxy.rules([]);
    const slow = ask(port, 'me', '/slow');
    await until('the slow request', () => slowSince > 0);
    await proxy.quiet(100, 5_000);
    // From when the backend had it, 300 ms to its answer and 100 of rest; a timer may be 1 ms early.
    const waited = performance.now() - slowSince;
    assert.equal((await slow).status, 200);
    assert.ok(waited >= 398, `quiet after ${waited} ms, before the slow answer and its rest`);
    const again = performance.now();
    await proxy.quiet(100, 5_000);
    assert.ok(performance.now() - again < 100, 'already quiet');
  });

  it('lets the process end that started it, with connections still open', async () => {
    const proxyAt = JSON.stringify(import.meta.resolve('../../../src/adapters/story-proxy.mts'));
    const at = (upstream.address() as AddressInfo).port;
    const service = spawn(
      process.execPath,
      [
        '--input-type=module',
        '--eval',
        `import { startProxy } from ${proxyAt};
         const proxy = startProxy(0, { host: '127.0.0.1', port: ${at} });
         console.log(await proxy.ready);
         process.stdin.resume();`,
      ],
      { stdio: ['pipe', 'pipe', 'inherit'] },
    );
    const ended = once(service, 'exit');
    const [line] = (await once(service.stdout, 'data')) as [Buffer];
    const { seen } = upgrade(Number(line));
    await until('the upgraded connection', () => seen.text.includes('101'));
    const unanswered = assert.rejects(ask(Number(line), 'x', '/never'));
    await sleep(50);
    // What keeps the service running ends; its proxy must not.
    service.stdin.end();
    const late = setTimeout(() => service.kill('SIGKILL'), 3_000);
    assert.deepEqual(await ended, [0, null]);
    clearTimeout(late);
    await unanswered;
  });

  it('gives up waiting for quiet at its limit, with a request that never ends', async () => {
    proxy.rules([]);
    const stuck = ask(port, 'me', '/never').catch(() => 'closed');
    await sleep(50);
    const start = performance.now();
    await proxy.quiet(100, 300);
    const waited = performance.now() - start;
    assert.ok(waited >= 290 && waited < 1_000, `waited ${waited} ms`);
    upstream.closeAllConnections();
    assert.equal(await stuck, 'closed');
  });

  it('ends an answer the backend dies in the middle of, as a phone would see it', async () => {
    proxy.rules([]);
    const start = performance.now();
    const answer = await ask(port, 'me', '/dies');
    const late = setTimeout(() => upstream.closeAllConnections(), 3_000);
    const read = answer.text();
    await assert.rejects(Promise.race([read, sleep(2_000)]), /terminated/);
    clearTimeout(late);
    assert.ok(performance.now() - start < 2_000);
  });

  it('is quiet soon after the app gives a request up', async () => {
    proxy.rules([]);
    const given = new AbortController();
    const asked = fetch(`http://127.0.0.1:${port}/never`, { signal: given.signal });
    await sleep(50);
    given.abort();
    await assert.rejects(asked, /abort/);
    const start = performance.now();
    await proxy.quiet(100, 3_000);
    assert.ok(performance.now() - start < 1_500, 'it waited for an answer nobody is there for');
  });

  it('ends a connection when the backend ends its side', async () => {
    const { seen } = upgrade(port);
    await until('the upgrade', () => seen.text.includes('101'));
    for (const socket of upgraded) socket.destroy();
    await until('the connection ending with the backend', () => seen.closed);
  });
});

describe('startProxy, away from a working backend', () => {
  it('refuses requests and upgrades when the backend is not there', async () => {
    const proxy = startProxy(0, { host: '127.0.0.1', port: 9 });
    const port = await proxy.ready;
    await assert.rejects(ask(port, 'me'), /fetch failed/);
    const { seen } = upgrade(port);
    await until('the upgrade refused', () => seen.closed);
    await proxy.close();
  });

  it('says so when its port is taken', async () => {
    const first = startProxy(0, { host: '127.0.0.1', port: 9 });
    const port = await first.ready;
    const second = startProxy(port, { host: '127.0.0.1', port: 9 });
    await assert.rejects(second.ready, /EADDRINUSE/);
    await first.close();
  });

  it('lets go of a held request when it closes', async () => {
    const proxy = startProxy(0, { host: '127.0.0.1', port: 9 });
    const port = await proxy.ready;
    proxy.rules([{ effect: 'hold' }]);
    const held = ask(port, 'me').then(
      () => 'answered',
      () => 'closed',
    );
    await sleep(100);
    await proxy.close();
    assert.equal(await held, 'closed');
  });
});
