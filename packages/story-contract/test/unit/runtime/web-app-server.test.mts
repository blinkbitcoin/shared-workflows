import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import { type AddressInfo, connect, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, describe, it } from 'node:test';
import { type ServedApp, webServer } from '../../../src/runtime/web-app-server.mts';

const rootDir = mkdtempSync(path.join(tmpdir(), 'web-server-'));
const put = (file: string, text = file) => {
  const at = path.join(rootDir, file);
  mkdirSync(path.dirname(at), { recursive: true });
  writeFileSync(at, text);
  return at;
};
const bundle = put('app.js', 'start();');
const PRICES = { data: { prices: [1] } };
/** The server of an app in a folder of its own, with this backend. */
const served = (backend: number, own: Partial<ServedApp> = {}) =>
  webServer({
    rootDir,
    html: '<div id="root"></div>',
    bundle,
    fontFolders: [path.join(rootDir, 'none'), path.join(rootDir, 'fonts')],
    files: {
      '/engine.wasm': put('node_modules/engine/engine.wasm'),
      '/lost.wasm': path.join(rootDir, 'lost.wasm'),
    },
    backend,
    assetTypes: ['png', 'txt'],
    absent: ['welcomeProfile'],
    answer: (body) => (body.includes('prices') ? PRICES : null),
    ...own,
  });
const portOf = (server: Server) => (server.address() as AddressInfo).port;
const listening = (server: Server) =>
  new Promise<Server>((done) => server.listen(0, '127.0.0.1', () => done(server)));

type Asked = { method?: string; url?: string; host?: string; body: string };
const asked: Asked[] = [];
const bodyOf = async (request: IncomingMessage) => {
  let body = '';
  for await (const part of request) body += part;
  return body;
};

let backend: Server;
let page: Server;
let origin: string;

before(async () => {
  put('fonts/Lato.ttf');
  put('images/logo.png', 'small');
  put('images/logo@2x.png', 'large');
  put('images/50%.png');
  put('notes.txt');
  put('.settings');
  backend = await listening(
    createServer(async (request, response) => {
      const { method, url, headers } = request;
      asked.push({ method, url, host: headers.host, body: await bodyOf(request) });
      response.writeHead(201, { 'x-from': 'backend' }).end('{"data":1}');
    }),
  );
  backend.on('upgrade', (request: IncomingMessage, socket: Socket) => {
    asked.push({ url: request.url, host: request.headers.host, body: '' });
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n',
    );
    socket.end();
  });
  page = await listening(served(portOf(backend)));
  origin = `http://127.0.0.1:${portOf(page)}`;
});
after(() => {
  for (const server of [page, backend]) {
    server.closeAllConnections();
    server.close();
  }
});
beforeEach(() => {
  asked.length = 0;
});

const typeOf = async (url: string) => {
  const response = await fetch(origin + url);
  await response.arrayBuffer();
  return response.status === 200 ? response.headers.get('content-type') : response.status;
};

const kept = async (url: string) => (await fetch(origin + url)).headers.get('cache-control') ?? '';

describe('the page and its files', () => {
  it('are the page, and the bundle it was given', async () => {
    assert.match(await (await fetch(origin)).text(), /<div id="root">/);
    assert.equal(await (await fetch(`${origin}/app.js`)).text(), 'start();');
  });

  it('are the app’s own files, by the names the bundle gives them', async () => {
    assert.equal(await typeOf('/engine.wasm'), 'application/wasm');
    assert.equal(await typeOf('/fonts/Lato.ttf'), 'font/ttf');
    assert.equal(await typeOf('/assets/notes.txt'), 'application/octet-stream');
    assert.equal(
      await typeOf(`/assets/?unstable_path=${encodeURIComponent('notes.txt')}`),
      'application/octet-stream',
    );
    assert.equal(await (await fetch(`${origin}/assets/images/logo.png`)).text(), 'large');
    assert.equal(await typeOf('/assets/images/50%25.png'), 'image/png');
    assert.equal(
      await typeOf(`/assets/?unstable_path=${encodeURIComponent('images/50%.png')}`),
      'image/png',
    );
    assert.equal(await typeOf('/lost.wasm'), 404);
    assert.equal(await typeOf('/fonts/none.ttf'), 404);
    assert.equal(await typeOf('/assets/images/none.png'), 404);
  });

  it('are not there when the name is a folder, and the server stays up', async () => {
    assert.equal(await typeOf('/assets/images'), 404);
    assert.equal(await typeOf('/app.js'), 'text/javascript');
  });

  it('are not kept from the build before: only what never changes is', async () => {
    assert.equal(await kept('/app.js'), 'no-cache');
    assert.match(await kept('/fonts/Lato.ttf'), /max-age/);
  });

  it('are none but the kinds the bundle has, and never those of the folder it runs in', async () => {
    assert.equal(await typeOf('/assets/.settings'), 404);
    assert.equal(await typeOf('/assets/node_modules/engine/engine.wasm'), 404);
    assert.equal(await typeOf('/fonts/package.json'), 404);
  });

  it('stay inside the app', async () => {
    assert.equal(
      await typeOf(
        `/assets/?unstable_path=${encodeURIComponent('../../../../../../../etc/hosts')}`,
      ),
      404,
    );
  });
});

/** What the server answers to bytes a browser would not send, once it hangs up or `ms` later. */
const raw = (port: number, text: string, ms = 1000) =>
  new Promise<string>((done) => {
    let got = '';
    const socket = connect(port, '127.0.0.1', () => socket.write(text));
    const over = () => done(got.split('\r\n')[0] ?? '');
    socket.on('data', (data) => {
      got += data;
      socket.destroy();
    });
    socket.on('error', over).on('close', over);
    setTimeout(() => socket.destroy(), ms).unref();
  });
const alive = async () => assert.equal(await typeOf('/'), 'text/html');

describe('a request that goes wrong is that request’s failure, and the server stays up', () => {
  for (const address of ['/assets/50%.png', '/fonts/%zz.ttf', '/assets/a%00.png'])
    it(`one for ${address}`, async () => {
      assert.equal(await typeOf(address), 400);
      await alive();
    });

  it('one that leaves in the middle of what it sends', async () => {
    const half = 'POST /graphql HTTP/1.1\r\nHost: localhost\r\nContent-Length: 100\r\n\r\n{"que';
    assert.equal(await raw(portOf(page), half, 50), '');
    await alive();
    assert.deepEqual(asked, []);
  });

  it('one for a file that cannot be read', async () => {
    chmodSync(put('images/locked.png'), 0o000);
    await assert.rejects(typeOf('/assets/images/locked.png'));
    await alive();
  });

  it('one the app’s own answer breaks on, which says so', async () => {
    const broken = await listening(
      served(portOf(backend), {
        answer: () => {
          throw new Error('no such price');
        },
      }),
    );
    const at = `http://127.0.0.1:${portOf(broken)}/graphql`;
    const twice = [await fetch(at, { method: 'POST' }), await fetch(at, { method: 'POST' })];
    for (const response of twice) {
      assert.equal(response.status, 500);
      assert.match(await response.text(), /no such price/);
    }
    broken.closeAllConnections();
    broken.close();
  });
});

const pageFor = (host: string, more = '') => `GET / HTTP/1.1\r\nHost: ${host}\r\n${more}\r\n`;

describe('who is answered', () => {
  it('is a page on this computer, by either of its names', async () => {
    for (const host of ['localhost', 'localhost:8083', '127.0.0.1:8083'])
      assert.equal(await raw(portOf(page), pageFor(host)), 'HTTP/1.1 200 OK');
  });

  it('is no page elsewhere that was led here by its name', async () => {
    for (const host of ['a.example', 'localhost.a.example:8083'])
      assert.equal(await raw(portOf(page), pageFor(host)), 'HTTP/1.1 403 Forbidden');
    assert.equal(await raw(portOf(page), 'GET / HTTP/1.0\r\n\r\n'), 'HTTP/1.1 403 Forbidden');
    const upgrade = 'Upgrade: websocket\r\nConnection: Upgrade\r\n';
    assert.equal(await raw(portOf(page), pageFor('a.example', upgrade)), '');
    assert.deepEqual(asked, []);
  });
});

const ask = async (body: object) =>
  (await fetch(`${origin}/graphql`, { method: 'POST', body: JSON.stringify(body) })).json();

describe('what the app asks its backend', () => {
  it('goes on to the backend as it is, and its answer comes back', async () => {
    const body = JSON.stringify({ query: '{ me { id } }' });
    const response = await fetch(`${origin}/graphql?a=1`, { method: 'POST', body });
    assert.deepEqual([response.status, response.headers.get('x-from')], [201, 'backend']);
    assert.equal(await response.text(), '{"data":1}');
    const host = `localhost:${portOf(backend)}`;
    assert.deepEqual(asked, [{ method: 'POST', url: '/graphql?a=1', host, body }]);
  });

  it('goes on to the backend outside GraphQL too, such as a login', async () => {
    await (await fetch(`${origin}/auth/login`, { method: 'POST', body: 'welcomeProfile' })).text();
    assert.deepEqual([asked[0]?.url, asked[0]?.body], ['/auth/login', 'welcomeProfile']);
  });

  it('goes on to the backend with a slash too many, as it would from a phone', async () => {
    const response = await fetch(`${origin}//graphql`, { method: 'POST', body: '{}' });
    assert.equal(await response.text(), '{"data":1}');
    assert.equal(asked[0]?.url, '//graphql');
  });

  it('fails at once when the backend’s answer is cut off in the middle', async () => {
    const cutting = await listening(
      createServer((_request, response) => {
        response.writeHead(200, { 'content-type': 'application/json' });
        response.write('{"data":', () => response.destroy());
      }),
    );
    const between = await listening(served(portOf(cutting)));
    const signal = AbortSignal.timeout(5000);
    const reading = fetch(`http://127.0.0.1:${portOf(between)}/graphql`, {
      method: 'POST',
      body: '{}',
      signal,
    }).then((response) => response.text());
    await assert.rejects(reading);
    assert.equal(signal.aborted, false);
    for (const server of [between, cutting]) server.close();
  });

  it('takes the app’s own answer when it comes later, and undefined for none', async () => {
    const answers = [async () => PRICES, async () => null, () => undefined];
    const got: unknown[] = [];
    for (const answer of answers) {
      const own = await listening(served(portOf(backend), { answer }));
      const at = `http://127.0.0.1:${portOf(own)}/graphql`;
      got.push(await (await fetch(at, { method: 'POST', body: '{}' })).json());
      own.closeAllConnections();
      own.close();
    }
    assert.deepEqual(got, [PRICES, { data: 1 }, { data: 1 }]);
  });

  it('is answered here when the backend under test cannot', async () => {
    const absent = (await ask({ query: '{ me { welcomeProfile { id } } }' })) as { data: null };
    assert.equal(absent.data, null);
    assert.deepEqual(await ask({ query: '{ prices }' }), PRICES);
    assert.equal(asked.length, 2);
  });

  it('is not answered here either while the story proxy drops it', async () => {
    const down = await listening(createServer((request) => void request.socket.destroy()));
    const cutOff = await listening(served(portOf(down)));
    const body = JSON.stringify({ query: '{ me { welcomeProfile { id } } }' });
    await assert.rejects(
      fetch(`http://127.0.0.1:${portOf(cutOff)}/graphql`, { method: 'POST', body }),
    );
    for (const server of [cutOff, down]) server.close();
  });

  it('goes on to the backend when it is no JSON, for the backend to refuse', async () => {
    const response = await fetch(`${origin}/graphql`, { method: 'POST', body: 'no json' });
    assert.equal(response.status, 201);
    assert.equal(asked[0]?.body, 'no json');
  });

  it('opens its web sockets there too', async () => {
    const socket = new WebSocket(`${origin.replace('http', 'ws')}/graphqlws`);
    await new Promise((done) => socket.addEventListener('close', done));
    assert.equal(asked[0]?.url, '/graphqlws');
    assert.equal(asked[0]?.host, `localhost:${portOf(backend)}`);
  });

  it('hangs up on the backend when the page goes away in the middle', async () => {
    const quiet = createServer();
    const left = new Promise((done) => {
      quiet.on('upgrade', (_request, socket: Socket) => {
        socket.on('end', () => done(socket.destroy())).resume();
        leave();
      });
    });
    const between = await listening(served(portOf(await listening(quiet))));
    const client = connect(portOf(between), '127.0.0.1');
    const leave = () => client.resetAndDestroy();
    client.write(
      'GET /graphqlws HTTP/1.1\r\nHost: localhost\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n',
    );
    await left;
    quiet.close();
    between.close();
  });

  it('lets go of a request the story proxy holds when the page goes away', async () => {
    const holding = createServer();
    const letGo = new Promise((done) => {
      holding.on('request', (request) => {
        request.socket.on('close', done);
        leaving.abort();
      });
    });
    const leaving = new AbortController();
    const between = await listening(served(portOf(await listening(holding))));
    const asking = fetch(`http://127.0.0.1:${portOf(between)}/graphql`, {
      method: 'POST',
      body: '{}',
      signal: leaving.signal,
    });
    await assert.rejects(asking, /aborted/);
    await letGo;
    holding.close();
    between.close();
  });

  it('loses its connection when the story proxy drops it, as a phone does', async () => {
    const gone = await listening(createServer());
    const port = portOf(gone);
    await new Promise((done) => gone.close(done));
    const alone = await listening(served(port));
    const at = `127.0.0.1:${portOf(alone)}`;
    await assert.rejects(fetch(`http://${at}/graphql`, { method: 'POST', body: '{}' }));
    const socket = new WebSocket(`ws://${at}/graphqlws`);
    await new Promise((done) => socket.addEventListener('close', done));
    alone.closeAllConnections();
    alone.close();
  });
});
