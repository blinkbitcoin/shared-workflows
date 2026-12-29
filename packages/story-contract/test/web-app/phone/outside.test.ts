import assert from 'node:assert/strict';
import { page } from '../page.ts';

const PAGE = location.origin;
const SOCKET = PAGE.replace('http', 'ws');

/** What went out to the network, as the browser was asked for it. */
const asked: string[] = [];
/** What went with the last of them. */
let sent: RequestInit | undefined;
let answer: () => Promise<Response> = async () => new Response('ok');

class PageRequest {
  open(method: string, url: string) {
    asked.push(`${method} ${url}`);
  }
}
class Socket {
  constructor(url: string) {
    asked.push(url);
  }
}

let playServer: typeof import('../../../src/web-app/phone/outside.ts').playServer;
beforeAll(() => {
  Object.assign(globalThis, {
    XMLHttpRequest: PageRequest,
    WebSocket: Socket,
    fetch: (address: string, init?: RequestInit) => {
      sent = init;
      asked.push(address);
      return answer();
    },
  });
  page({
    hosts: {
      'https://api.example': '',
      'https://places.example/v4': '/places/v4',
      'wss://ws.example/graphql': '/graphqlws',
    },
  });
  ({ playServer } = require('../../../src/web-app/phone/outside.ts'));
});
beforeEach(() => {
  asked.length = 0;
  answer = async () => new Response('ok');
});

describe('the hosts the app knows, from a page', () => {
  const computer = `10.0.2.2:${location.port}`;
  const played: [what: string, asks: string, gets: string][] = [
    ['the computer, by its address on an emulator', `http://${computer}/a`, `${PAGE}/a`],
    ['a host of the app’s', 'https://api.example/graphql', `${PAGE}/graphql`],
    ['one with a path of its own', 'https://places.example/v4/1', `${PAGE}/places/v4/1`],
  ];
  for (const [what, asks, gets] of played)
    it(`answers ${what} from the page's own server`, async () => {
      await fetch(asks);
      new XMLHttpRequest().open('POST', asks);
      assert.deepEqual(asked, [gets, `POST ${gets}`]);
    });

  it('opens the subscriptions of both on the page’s own server', () => {
    new WebSocket(`ws://${computer}/graphqlws`);
    new WebSocket('wss://ws.example/graphql');
    assert.deepEqual(asked, [`${SOCKET}/graphqlws`, `${SOCKET}/graphqlws`]);
  });

  it('leaves any other address as it is, for the browser to refuse', async () => {
    await fetch('https://other.example/json');
    await fetch(new Request('https://example.com/a'));
    assert.deepEqual(asked, ['https://other.example/json', 'https://example.com/a']);
  });

  it('fails in React Native’s words, and lets the app’s own abort through', async () => {
    answer = async () => {
      throw new TypeError('Failed to fetch');
    };
    await assert.rejects(fetch('https://a.example'), { message: 'Network request failed' });
    answer = async () => {
      throw new DOMException('aborted', 'AbortError');
    };
    await assert.rejects(fetch('https://a.example'), { name: 'AbortError' });
  });

  it('answers a request that was made first as it answers an address', async () => {
    const headers = { 'x-from': 'app' };
    // Bytes that are no text arrive as they are.
    const bytes = new Uint8Array([98, 0, 255]);
    const put = new Request('https://api.example/a', { method: 'PUT', body: bytes, headers });
    await fetch(put);
    assert.deepEqual(
      [asked, sent?.method, sent?.body],
      [[`${PAGE}/a`], 'PUT', new Uint8Array([98, 0, 255]).buffer],
    );
    assert.equal(new Headers(sent?.headers).get('x-from'), 'app');
    assert.equal(sent?.signal, put.signal);
    await fetch(new Request('https://api.example/b'));
    assert.deepEqual([asked[1], sent?.method, sent?.body], [`${PAGE}/b`, 'GET', undefined]);
    await fetch(new Request('https://api.example/c', { method: 'POST' }), { method: 'DELETE' });
    assert.equal(sent?.method, 'DELETE');
    answer = async () => {
      throw new TypeError('Failed to fetch');
    };
    const refused = fetch(new Request('https://a.example'));
    await assert.rejects(refused, { message: 'Network request failed' });
  });

  it('asks a server the app plays in the page first, and nobody else when it answers', async () => {
    playServer((url, body) =>
      url.startsWith('https://modes.example') ? Response.json({ mode: body }) : null,
    );
    const told = await fetch('https://modes.example', { method: 'POST', body: 'anon' });
    expect(await told.json()).toEqual({ mode: 'anon' });
    const made = new Request('https://modes.example/a', { method: 'POST', body: 'made' });
    expect(await (await fetch(made)).json()).toEqual({ mode: 'made' });
    expect(await (await fetch(new Request('https://modes.example/a'))).json()).toEqual({});
    assert.deepEqual(asked, []);
    await fetch('https://api.example/a');
    assert.deepEqual(asked, [`${PAGE}/a`]);
  });
});
