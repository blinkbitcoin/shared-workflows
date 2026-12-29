/*
 * What the phone's system does for the app, as the app meets it: links, the foreground, the
 * permissions, dialogs and sheets, the network, timers, and a promise nobody handles.
 */
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInThisContext } from 'node:vm';
import { Alert, Linking, Platform, Share } from 'react-native';
import type { Rule } from '../../../src/domain/network-rules.mts';
import {
  diskPath,
  factoryReset,
  killApp,
  type PlayedServer,
  phone,
  setOnline,
} from '../../../src/jest/phone/phone';
import {
  breakNetwork,
  installNetwork,
  installRejections,
  installTimers,
  networkQuiet,
} from '../../../src/jest/phone/system';
import {
  closeServers,
  moment,
  outcome,
  outOfTheBox,
  serve,
  startWith,
} from '../../../src/jest/phone/testing';

const android = Platform.OS === 'android';
/** What the app calls the computer the phone runs on: an Android emulator has a name of its own. */
const COMPUTER = android ? '10.0.2.2' : '127.0.0.1';
const onTop = () => phone().running.dialogs.at(-1);
/** What Back, or a sheet's close button, does: the window goes, and whoever opened it is told. */
const close = () => phone().running.dialogs.pop()?.onDismiss?.();

beforeEach(outOfTheBox);
afterEach(closeServers);

describe('links', () => {
  it('start the app, or reach it while it runs until it stops listening', async () => {
    expect(await Linking.getInitialURL()).toBeNull();
    phone().launchLink = 'shop://start';
    expect(await Linking.getInitialURL()).toBe('shop://start');

    const heard = jest.fn();
    const listening = Linking.addEventListener('url', heard);
    for (const listener of phone().running.linkListeners) listener({ url: 'shop://later' });
    expect(heard).toHaveBeenCalledWith({ url: 'shop://later' });
    listening.remove();
    expect(phone().running.linkListeners.size).toBe(0);
  });
});

describe('permissions', () => {
  /** The camera's, by the name this phone has for it and by the other's. */
  const cameras = ({ ANDROID, IOS }: Record<'ANDROID' | 'IOS', { CAMERA: string }>) =>
    android
      ? { camera: ANDROID.CAMERA, theirs: IOS.CAMERA }
      : { camera: IOS.CAMERA, theirs: ANDROID.CAMERA };

  it('are granted until a person says otherwise, asked for or only looked up', async () => {
    const { check, request, PERMISSIONS, RESULTS } = startWith('react-native-permissions');
    const { camera } = cameras(PERMISSIONS);
    expect(await check(camera)).toBe(RESULTS.GRANTED);
    phone().permissions.set(camera, RESULTS.BLOCKED);
    expect(await request(camera)).toBe(RESULTS.BLOCKED);
  });

  it('of the other kind of phone are not to be had on this one', async () => {
    const { check, request, PERMISSIONS, RESULTS } = startWith('react-native-permissions');
    const { theirs } = cameras(PERMISSIONS);
    phone().permissions.set(theirs, RESULTS.GRANTED);
    expect(await check(theirs)).toBe(RESULTS.UNAVAILABLE);
    expect(await request(theirs)).toBe(RESULTS.UNAVAILABLE);
  });

  it('refused for good, are looked up as such on an iPhone and only as refused on Android', async () => {
    const { check, PERMISSIONS, RESULTS } = startWith('react-native-permissions');
    const { camera } = cameras(PERMISSIONS);
    phone().permissions.set(camera, RESULTS.BLOCKED);
    expect(await check(camera)).toBe(android ? RESULTS.DENIED : RESULTS.BLOCKED);
  });

  describe('through React Native’s own Android dialogs', () => {
    const start = () =>
      startWith('react-native/Libraries/PermissionsAndroid/PermissionsAndroid').default;

    if (android)
      it('read the same', async () => {
        const dialogs = start();
        const { PERMISSIONS, RESULTS } = dialogs;
        const { CAMERA, READ_CONTACTS, POST_NOTIFICATIONS } = PERMISSIONS;
        phone().permissions.set(CAMERA, 'denied');
        phone().permissions.set(READ_CONTACTS, 'blocked');
        expect(await dialogs.requestMultiple([CAMERA, READ_CONTACTS, POST_NOTIFICATIONS])).toEqual({
          [CAMERA]: RESULTS.DENIED,
          [READ_CONTACTS]: RESULTS.NEVER_ASK_AGAIN,
          [POST_NOTIFICATIONS]: RESULTS.GRANTED,
        });
        expect(await dialogs.check(CAMERA)).toBe(false);
        expect(await dialogs.check(POST_NOTIFICATIONS)).toBe(true);
      });
    else
      it('are never given on an iPhone, which has no such dialogs', async () => {
        const dialogs = start();
        const { CAMERA } = dialogs.PERMISSIONS;
        phone().permissions.set(CAMERA, 'granted');
        expect(await dialogs.check(CAMERA)).toBe(false);
        expect(await dialogs.request(CAMERA)).toBe('denied');
        expect(await dialogs.requestMultiple([CAMERA])).toEqual({});
      });
  });
});

describe('an alert', () => {
  it('reads as the app wrote it, and hands a tap to the button', () => {
    const chosen = jest.fn();
    Alert.alert('Sure?', 'It is final', [{ text: 'Yes', onPress: chosen }]);
    expect(onTop()).toMatchObject({ title: 'Sure?', message: 'It is final' });
    expect(onTop()?.buttons.map(({ text }) => text)).toEqual(['Yes']);
    onTop()?.buttons[0]?.onPress?.();
    expect(chosen).toHaveBeenCalledTimes(1);
  });

  it('has an OK button when the app gave none', () => {
    Alert.alert('Done');
    Alert.alert(undefined as unknown as string);
    expect(phone().running.dialogs).toMatchObject([
      { title: 'Done', message: '', buttons: [{ text: 'OK' }] },
      { title: '', message: '', buttons: [{ text: 'OK' }] },
    ]);
  });

  it(`${android ? 'has room for three buttons, the last of which is OK without a word of its own, on Android' : 'has every button the app gave, on an iPhone'}`, () => {
    const texts = () => onTop()?.buttons.map(({ text }) => text);
    Alert.alert(
      'Which?',
      '',
      ['One', 'Two', 'Three', 'Four'].map((text) => ({ text })),
    );
    expect(texts()).toEqual(android ? ['One', 'Two', 'Three'] : ['One', 'Two', 'Three', 'Four']);
    Alert.alert('Which?', '', [{ text: 'No' }, {}]);
    expect(texts()).toEqual(['No', android ? 'OK' : '']);
    // An empty list is no list to an iPhone, and a dialog with nothing to tap on Android.
    Alert.alert('Wait', '', []);
    expect(texts()).toEqual(android ? [] : ['OK']);
  });

  it(`${android ? 'closes by Back only when asked to be, on Android' : 'never closes without a choice, on an iPhone'}`, () => {
    Alert.alert('One', '', []);
    expect(onTop()?.cancelable).toBe(false);
    Alert.alert('Two', '', [], { cancelable: true, onDismiss: () => {} });
    expect(onTop()?.cancelable).toBe(android);
  });
});

describe('the share sheet', () => {
  it('needs something to share', () => {
    expect(() => Share.share({ title: 'only a title' } as never)).toThrow(
      'At least one of URL or message is required',
    );
  });

  if (android)
    it('answers “shared” at once and shows the message alone, on Android', async () => {
      const shared = Share.share({ message: 'hello', url: 'https://example.com' });
      expect(await shared).toMatchObject({ action: Share.sharedAction });
      expect(onTop()).toMatchObject({
        message: 'hello',
        details: [],
        buttons: [],
        cancelable: true,
      });
      close();
    });
  else {
    it('answers when it closes, and shows the link too, on an iPhone', async () => {
      const shared = Share.share({ message: 'hello', url: 'https://example.com' });
      expect(onTop()).toMatchObject({
        message: 'hello',
        details: ['https://example.com'],
        buttons: [{ text: 'Close' }],
      });
      expect(await outcome(shared)).toBe('nothing');
      phone().running.dialogs.pop()?.buttons[0]?.onPress?.();
      expect(await shared).toMatchObject({ action: Share.dismissedAction });
    });

    it('shows a link alone, and answers nothing to an app that was killed, on an iPhone', async () => {
      const shared = Share.share({ url: 'https://example.com' });
      expect(onTop()?.message).toBe('https://example.com');
      const sheet = onTop();
      killApp();
      sheet?.onDismiss?.();
      expect(await outcome(shared)).toBe('nothing');
    });
  }

  describe('of react-native-share', () => {
    const sharing = () => startWith('react-native-share').default;
    const open = async (options: object) => {
      const library = sharing();
      const call = library.open(options).catch((error: Error) => error.message);
      const sheet = onTop();
      close();
      return { sheet, answer: await call };
    };

    it('fails when closed without sharing, unless the app asked for an answer', async () => {
      expect((await open({ message: 'hello' })).answer).toBe('User did not share');
      expect((await open({ message: 'hello', failOnCancel: false })).answer).toEqual({
        success: false,
        dismissedAction: true,
        message: android ? 'CANCELED' : null,
      });
    });

    it('reads a web link whole and a file by its name', async () => {
      const read = async (options: object) => {
        const { sheet } = await open(options);
        return [sheet?.message, ...(sheet?.details ?? [])];
      };
      expect(await read({ message: 'see', url: 'https://example.com/a' })).toEqual([
        'see',
        'https://example.com/a',
      ]);
      expect(await read({ urls: ['file:///data/a.csv', 'file:///data/b.csv'] })).toEqual([
        'a.csv',
        'b.csv',
      ]);
      expect(await read({ url: 'data:text/csv;base64,YQ==', filename: 'list' })).toEqual(['list']);
      expect(await read({ url: 'data:text/csv;base64,YQ==' })).toEqual(['']);
    });

    it('answers nothing to an app that was killed', async () => {
      const call = sharing().open({ message: 'hello' });
      const sheet = onTop();
      killApp();
      sheet?.onDismiss?.();
      expect(await outcome(call)).toBe('nothing');
    });
  });
});

describe('the network', () => {
  type Seen = { method?: string; url?: string; body: string };
  const seen: Seen[] = [];
  const json = { 'Content-Type': 'application/json' };
  /** A backend on this computer that answers every request the same. */
  const backend = (status = 200, body = '{"data":1}') => {
    seen.length = 0;
    return serve(async (request, response) => {
      let sent = '';
      for await (const chunk of request) sent += chunk;
      seen.push({ method: request.method, url: request.url, body: sent });
      response.writeHead(status, json).end(body);
    });
  };
  /** A backend that takes a request and keeps it waiting. */
  const silent = async () => {
    let arrive: () => void;
    const arrived = new Promise<void>((resolve) => {
      arrive = resolve;
    });
    const left = jest.fn();
    let answer = () => {};
    const port = await serve((request, response) => {
      request.on('close', () => response.writableEnded || left());
      answer = () => void response.end('{}');
      arrive();
    });
    return { url: `http://localhost:${port}/`, arrived, left, answer: () => answer() };
  };
  const post = (url: string, body: unknown = {}, signal?: AbortSignal) =>
    fetch(url, { method: 'POST', body: JSON.stringify(body), signal });
  const refused = (call: Promise<unknown>) =>
    expect(call).rejects.toThrow(new TypeError('Network request failed'));

  it('reaches the computer it runs on, by an address, a URL or a request', async () => {
    const port = await backend();
    expect(await (await fetch(`http://localhost:${port}/a`)).json()).toEqual({ data: 1 });
    // The name an Android emulator has for the computer.
    await fetch(new URL(`http://${COMPUTER}:${port}/b`));
    await fetch(new Request(`http://127.0.0.1:${port}/c`, { method: 'POST', body: 'text' }));
    expect(seen).toEqual([
      { method: 'GET', url: '/a', body: '' },
      { method: 'GET', url: '/b', body: '' },
      { method: 'POST', url: '/c', body: 'text' },
    ]);
  });

  if (!android)
    it('has no name an Android emulator has for the computer, on an iPhone', async () => {
      const port = await backend();
      await refused(fetch(`http://10.0.2.2:${port}/`));
      expect(phone().refused).toEqual([`10.0.2.2:${port}`]);
      // Where a test says what stands in for it, that is where it goes.
      phone().standIns = { [`http://10.0.2.2:${port}`]: `http://127.0.0.1:${port}` };
      expect((await fetch(`http://10.0.2.2:${port}/a`)).status).toBe(200);
      expect(seen).toMatchObject([{ url: '/a' }]);
    });

  it('refuses any other host, and keeps its name for the test to report', async () => {
    await refused(fetch('https://example.com/page'));
    expect(phone().refused).toEqual(['example.com']);
  });

  it('refuses a host the app is known to do without, and reports nothing', async () => {
    phone().unreachable.add('example.com');
    await refused(fetch('https://example.com/page'));
    expect(phone().refused).toEqual([]);
  });

  it('reaches an outside host the test allows, by its name or its ending', async () => {
    // 0.0.0.0 is this computer too, and no name the phone knows for it: an outside host to it.
    const url = `http://0.0.0.0:${await backend()}/`;
    await refused(fetch(url));
    for (const allowed of ['0.0.0.0', '.0.0']) {
      phone().reachable = ['other.example', allowed];
      expect((await fetch(url)).status).toBe(200);
    }
    phone().online = false;
    await refused(fetch(url));
    expect(seen).toHaveLength(2);
  });

  it('keeps an address a local server stands in for on this computer', async () => {
    phone().standIns = { 'https://api.example': `http://127.0.0.1:${await backend()}` };
    await fetch('https://api.example/graphql?a=1');
    expect(seen).toMatchObject([{ url: '/graphql?a=1' }]);
    expect(phone().refused).toEqual([]);
  });

  describe('sent on to another address', () => {
    /** A server that sends each path in `to` on, and otherwise says what it was asked. */
    const sending = (to: Record<string, string>, status = 302) => {
      seen.length = 0;
      return serve(async (request, response) => {
        let sent = '';
        for await (const chunk of request) sent += chunk;
        seen.push({ method: request.method, url: request.url, body: sent });
        const location = to[request.url ?? ''];
        if (location === undefined) response.setHeader('x-asked', JSON.stringify(request.headers));
        else response.writeHead(status, location === '' ? {} : { location });
        response.end('here');
      });
    };

    it('follows, and tells the app where the answer came from', async () => {
      const port = await sending({ '/a': 'b?c=1', '/b?c=1': '/d' });
      const response = await fetch(`http://localhost:${port}/a`);
      expect([response.status, await response.text(), response.url]).toEqual([
        200,
        'here',
        `http://localhost:${port}/d`,
      ]);
    });

    it('goes to no other host than the app may ask itself', async () => {
      const port = await sending({ '/a': 'https://tracker.example/b' });
      await refused(fetch(`http://localhost:${port}/a`));
      expect(phone().refused).toEqual(['tracker.example']);
      // One the app may ask, that sends it on to one it may not.
      phone().refused = [];
      phone().reachable = ['0.0.0.0'];
      await refused(fetch(`http://0.0.0.0:${port}/a`));
      expect(phone().refused).toEqual(['tracker.example']);
    });

    it('goes where the test plays the server, or something stands in for it', async () => {
      const port = await sending({
        '/a': 'https://played.example/b',
        '/c': 'https://api.example/d',
      });
      phone().servers = { 'https://played.example/': () => ({ status: 200, body: 'played' }) };
      phone().standIns = { 'https://api.example': `http://127.0.0.1:${port}` };
      expect(await (await fetch(`http://localhost:${port}/a`)).json()).toBe('played');
      const response = await fetch(`http://localhost:${port}/c`);
      expect(await response.text()).toBe('here');
      expect(response.url).toBe('https://api.example/d');
    });

    it.each([
      [301, 'POST', 'GET', ''],
      [302, 'POST', 'GET', ''],
      [303, 'PUT', 'GET', ''],
      [302, 'PUT', 'PUT', 'text'],
      [307, 'POST', 'POST', 'text'],
      [308, 'POST', 'POST', 'text'],
    ])('by a %i, a %s goes on as a %s', async (status, method, then, body) => {
      const port = await sending({ '/a': '/b' }, status);
      await fetch(`http://localhost:${port}/a`, { method, body: 'text' });
      expect(seen[1]).toEqual({ method: then, url: '/b', body });
    });

    it('takes what says who the app is to no other server', async () => {
      const there = await sending({});
      const here = await sending({ '/a': '/b', '/c': `http://localhost:${there}/d` });
      const headers = { authorization: 'secret', cookie: 'secret', 'x-kept': 'yes' };
      const asked = async (path: string) => {
        const response = await fetch(`http://localhost:${here}${path}`, { headers });
        return JSON.parse(response.headers.get('x-asked') as string);
      };
      expect(await asked('/a')).toMatchObject(headers);
      const elsewhere = await asked('/c');
      expect(elsewhere).toMatchObject({ 'x-kept': 'yes' });
      expect([elsewhere.authorization, elsewhere.cookie]).toEqual([undefined, undefined]);
    });

    it('gives up going round in circles, and stays with an answer that names no address', async () => {
      const port = await sending({ '/a': '/a', '/b': '', '/c': 'http://[' });
      await refused(fetch(`http://localhost:${port}/a`));
      expect(seen).toHaveLength(21);
      for (const path of ['b', 'c'])
        expect((await fetch(`http://localhost:${port}/${path}`)).status).toBe(302);
    });
  });

  describe('for a request the app made an object of', () => {
    const request = (url: string, signal?: AbortSignal) =>
      new Request(url, {
        method: 'POST',
        body: JSON.stringify({ operationName: 'home', query: '{ cardHolder }' }),
        headers: { 'x-kept': 'yes' },
        signal,
      });

    it('sends it as it is, with what the app says beside it', async () => {
      let headers = {};
      const port = await serve((asked, response) => {
        headers = asked.headers;
        response.end();
      });
      await fetch(request(`http://localhost:${port}/`));
      expect(headers).toMatchObject({ 'x-kept': 'yes' });
      await fetch(request(`http://localhost:${port}/`), { headers: { 'x-new': 'yes' } });
      expect(headers).toMatchObject({ 'x-new': 'yes' });
      expect(headers).not.toHaveProperty('x-kept');
    });

    it('breaks it by a story’s fault, and answers for a field the backend lacks', async () => {
      const url = `http://localhost:${await backend()}/graphql`;
      phone().absent = ['cardHolder'];
      expect(await (await fetch(request(url))).json()).toMatchObject({ data: null });
      breakNetwork(['down'], [{ operations: ['home'], effect: 'refuse' }]);
      await refused(fetch(request(url)));
      expect(seen).toEqual([]);
    });

    it('names its operation when a server refuses it, and ends by its own signal', async () => {
      const port = await backend(400);
      await fetch(request(`http://localhost:${port}/graphql`));
      expect(phone().failed).toEqual([expect.stringMatching(/\/graphql \(home\)$/)]);
      const { url, arrived } = await silent();
      const given = new AbortController();
      const call = fetch(request(url, given.signal));
      await arrived;
      given.abort(new Error('the app gave up'));
      await expect(call).rejects.toThrow('the app gave up');
    });
  });

  // React Native's fetch answers once all of the answer is there (its XMLHttpRequest's load).
  describe('for an answer that comes in parts', () => {
    const parts = async () => {
      let finish = () => {};
      let cut = () => {};
      let begin: () => void;
      const begun = new Promise<void>((resolve) => {
        begin = resolve;
      });
      const left = jest.fn();
      const port = await serve((_request, response) => {
        response.on('close', () => response.writableEnded || left());
        response.write('one ');
        finish = () => void response.end('two');
        cut = () => response.destroy();
        begin();
      });
      return { port, begun, left, finish: () => finish(), cut: () => cut() };
    };

    it('waits for the last of them, and the request is on its way till then', async () => {
      const { port, begun, finish } = await parts();
      const call = fetch(`http://localhost:${port}/`);
      await begun;
      expect(await outcome(call)).toBe('nothing');
      expect(phone().running.requests.size).toBe(1);
      finish();
      expect(await (await call).text()).toBe('one two');
      expect(phone().running.requests.size).toBe(0);
    });

    it('fails when the rest never comes', async () => {
      const { port, begun, cut } = await parts();
      const call = fetch(`http://localhost:${port}/`);
      await begun;
      cut();
      await refused(call);
    });

    it('gives the app the parts of an outside host’s as they come, till the app is killed', async () => {
      const { port, begun, left } = await parts();
      phone().reachable = ['0.0.0.0'];
      const response = await fetch(`http://0.0.0.0:${port}/`);
      await begun;
      const reader = response.body?.getReader();
      expect(Buffer.from((await reader?.read())?.value ?? []).toString()).toBe('one ');
      killApp();
      await expect(reader?.read()).rejects.toThrow();
      await moment();
      expect(left).toHaveBeenCalled();
    });

    it('has none for an answer without a body', async () => {
      const port = await serve((_request, response) => void response.writeHead(204).end());
      const response = await fetch(`http://localhost:${port}/`);
      expect([response.status, response.body]).toEqual([204, null]);
    });
  });

  describe('for an address that is no host’s', () => {
    it('reads what the address itself holds, offline too', async () => {
      phone().online = false;
      expect(await (await fetch('data:text/plain;base64,aGVsbG8=')).text()).toBe('hello');
      const held = URL.createObjectURL(new Blob(['held']));
      expect(await (await fetch(held)).text()).toBe('held');
      expect(phone().refused).toEqual([]);
    });

    it('reads the app’s own file, and nothing else on the computer', async () => {
      writeFileSync(diskPath('/data/documents/a b.txt'), 'hello');
      expect(await (await fetch('file:///data/documents/a%20b.txt')).text()).toBe('hello');
      await refused(fetch(`file://${__filename}`));
      expect(phone().refused).toEqual([]);
      await expect(fetch('no address')).rejects.toThrow('no address');
    });
  });

  it('fails every request with the phone offline, as React Native’s fetch does', async () => {
    const port = await backend();
    phone().online = false;
    await refused(fetch(`http://localhost:${port}/`));
    expect(seen).toEqual([]);
  });

  it('fails as offline when the server drops the connection', async () => {
    const port = await serve((request) => request.socket.destroy());
    await refused(fetch(`http://localhost:${port}/`));
  });

  it('lets the app see its own abort as an abort', async () => {
    const { url, arrived } = await silent();
    const given = new AbortController();
    const call = fetch(url, { signal: given.signal });
    await arrived;
    given.abort(new Error('the app gave up'));
    await expect(call).rejects.toThrow('the app gave up');
  });

  it('never answers an app that was killed, and drops its connections', async () => {
    const { url, arrived, left } = await silent();
    const call = fetch(url);
    await arrived;
    expect(phone().running.requests.size).toBe(1);
    killApp();
    expect(await outcome(call)).toBe('nothing');
    expect(left).toHaveBeenCalled();
  });

  it('never hands an answer to an app whose phone was reset meanwhile', async () => {
    const { url, arrived, answer } = await silent();
    const call = fetch(url);
    await arrived;
    factoryReset();
    answer();
    expect(await outcome(call)).toBe('nothing');
  });

  it('keeps note of a request a server refused, with the operation it asked for', async () => {
    const port = await backend(400);
    const url = `http://localhost:${port}/graphql`;
    expect((await post(url, { operationName: 'home' })).status).toBe(400);
    await post(url, {});
    await fetch(url, { method: 'POST', body: 'no JSON' });
    await fetch(url);
    const line = `400 127.0.0.1:${port}/graphql`;
    expect(phone().failed.map((text) => text.replace('localhost', '127.0.0.1'))).toEqual([
      `${line} (home)`,
      line,
      line,
      line,
    ]);
  });

  it('writes down where each request went, when the run asks for it', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'network-log-'));
    process.env.STORY_NETWORK_LOG = join(folder, 'log');
    const port = await backend();
    try {
      await post(`http://${COMPUTER}:${port}/graphql?secret=1`, { operationName: 'home' });
      await refused(fetch('https://example.com/a'));
      phone().online = false;
      await refused(fetch(`http://localhost:${port}/a`));
      const lines = readFileSync(process.env.STORY_NETWORK_LOG, 'utf8').trim().split('\n');
      const by = `debug ${Platform.OS}`;
      expect(lines).toEqual([
        `${by} http://${COMPUTER}:${port}/graphql (home) -> http://127.0.0.1:${port}`,
        `${by} https://example.com/a -> no answer: not sent`,
        `${by} http://localhost:${port}/a -> no answer: the phone is offline`,
      ]);
    } finally {
      delete process.env.STORY_NETWORK_LOG;
      rmSync(folder, { recursive: true });
    }
  });

  it('is put in place once, however often it is asked for', () => {
    const inPlace = [fetch, WebSocket, setTimeout, setImmediate];
    installNetwork();
    installTimers();
    expect([fetch, WebSocket, setTimeout, setImmediate]).toEqual(inPlace);
  });

  describe('with a story’s fault on', () => {
    const only = (effect: 'refuse' | 'hold'): Rule => ({ operations: ['home'], effect });

    it('refuses what the fault names and lets the rest through', async () => {
      const url = `http://localhost:${await backend()}/graphql`;
      breakNetwork(['down'], [only('refuse')]);
      await refused(post(url, { operationName: 'home' }));
      expect((await post(url, { operationName: 'other' })).status).toBe(200);
      expect((await fetch(url)).status).toBe(200);
      expect(phone().faults.names).toEqual(['down']);
    });

    it('leaves a request it holds without an answer until the app gives up', async () => {
      const url = `http://localhost:${await backend()}/graphql`;
      breakNetwork(['slow'], [only('hold')]);
      expect(await outcome(post(url, { operationName: 'home' }))).toBe('nothing');
      const given = new AbortController();
      const call = post(url, { operationName: 'home' }, given.signal);
      await moment();
      given.abort(new Error('the app gave up'));
      await expect(call).rejects.toThrow('the app gave up');
      await expect(post(url, { operationName: 'home' }, given.signal)).rejects.toThrow(
        'the app gave up',
      );
      expect(seen).toEqual([]);
    });

    it('answers in the backend’s place what the fault says', async () => {
      const url = `http://localhost:${await backend()}/graphql`;
      breakNetwork(['said'], [{ operations: ['home'], effect: 'answer', answer: { data: 2 } }]);
      expect(await (await post(url, { operationName: 'home' })).json()).toEqual({ data: 2 });
      expect(seen).toEqual([]);
    });

    it('touches only the backend: an outside host answers as before', async () => {
      const url = `http://0.0.0.0:${await backend()}/`;
      phone().reachable = ['0.0.0.0'];
      breakNetwork(['down'], [{ effect: 'refuse' }]);
      expect((await fetch(url)).status).toBe(200);
    });
  });

  describe('at rest', () => {
    it('is once nothing was asked for a while', async () => {
      const { url, arrived, answer } = await silent();
      const call = fetch(url);
      await arrived;
      const quiet = networkQuiet();
      await moment(250);
      answer();
      await call;
      const from = Date.now();
      await quiet;
      expect(Date.now() - from).toBeGreaterThan(450);
    });

    it('is waited for so long and no longer', async () => {
      const { url, arrived } = await silent();
      void fetch(url).catch(() => {});
      await arrived;
      const now = Date.now();
      const clock = jest.spyOn(Date, 'now').mockReturnValue(now);
      const quiet = networkQuiet();
      expect(await outcome(quiet)).toBe('nothing');
      clock.mockReturnValue(now + 15_000);
      expect(await outcome(quiet)).toEqual({ answer: undefined });
      clock.mockRestore();
    });
  });

  describe('for a field the backend does not have', () => {
    const asked = { query: '{ cardHolder }' };

    it('answers itself, and asks the backend nothing', async () => {
      const url = `http://localhost:${await backend()}/graphql`;
      phone().absent = ['cardHolder'];
      const response = await post(url, asked);
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ data: null });
      expect(seen).toEqual([]);
    });

    it('asks the story proxy first whether it lets the app through', async () => {
      phone().absent = ['cardHolder'];
      phone().throughProxy = true;
      const url = `http://localhost:${await backend()}/graphql`;
      expect((await post(url, asked)).status).toBe(200);
      expect(seen).toMatchObject([{ method: 'HEAD', url: '/' }]);

      const cut = await serve((request) => request.socket.destroy());
      await refused(post(`http://localhost:${cut}/graphql`, asked));
    });
  });

  describe('with an outside server the test plays', () => {
    const SERVER = 'https://played.example/';
    const plays = (server: PlayedServer) => {
      phone().servers = { [SERVER]: jest.fn(server) };
      return phone().servers[SERVER] as jest.Mock;
    };

    it('hands it the request and the app its answer, as from that server', async () => {
      const server = plays(() => ({ status: 409, body: 'taken' }));
      const response = await post(`${SERVER}a?b=1`, { c: 2 });
      expect([response.status, await response.json(), response.url]).toEqual([
        409,
        'taken',
        `${SERVER}a?b=1`,
      ]);
      await fetch(`${SERVER}b`);
      await fetch(new Request(`${SERVER}c`, { method: 'PUT', body: 'text' }));
      expect(server.mock.calls.map(([{ method, url, body }]) => [method, url.href, body])).toEqual([
        ['POST', `${SERVER}a?b=1`, '{"c":2}'],
        ['GET', `${SERVER}b`, ''],
        ['PUT', `${SERVER}c`, 'text'],
      ]);
      expect(phone().refused).toEqual([]);
    });

    it('says what went wrong in it, which is the test’s to put right', async () => {
      plays(() => {
        throw new Error('no such route');
      });
      await expect(fetch(`${SERVER}a`)).rejects.toThrow('no such route');
    });

    it('treats what the server does not play as any outside address', async () => {
      plays(() => null);
      await refused(fetch(`${SERVER}a`));
      expect(phone().refused).toEqual(['played.example']);
    });

    it('is not reached with the phone offline', async () => {
      const server = plays(() => ({ status: 200, body: 1 }));
      phone().online = false;
      await refused(fetch(`${SERVER}a`));
      expect(server).not.toHaveBeenCalled();
    });

    it('answers neither a killed app nor a request the app gave up', async () => {
      plays(() => ({ status: 200, body: 1 }));
      const gone = AbortSignal.abort(new Error('the app gave up'));
      await expect(fetch(`${SERVER}a`, { signal: gone })).rejects.toThrow('the app gave up');
      const call = fetch(`${SERVER}a`);
      killApp();
      expect(await outcome(call)).toBe('nothing');
    });
  });

  describe('for live updates', () => {
    /** As much of a WebSocket server as opening and closing one takes. */
    const accepting = (server: Server) =>
      server.on('upgrade', (request, socket) => {
        const key = `${request.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`;
        const accept = createHash('sha1').update(key).digest('base64');
        socket.write(
          `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`,
        );
        socket.on('data', () => socket.end());
        socket.on('error', () => {});
      });
    const live = () => serve(() => {}, accepting);
    const event = (socket: WebSocket, name: 'open' | 'error' | 'close') =>
      Promise.race([
        new Promise<void>((resolve) => socket.addEventListener(name, () => resolve())),
        moment(3000).then(() => Promise.reject(new Error(`the socket had no "${name}"`))),
      ]);

    it('connects to the backend, until the app is killed', async () => {
      const socket = new WebSocket(`ws://${COMPUTER}:${await live()}/graphqlws`);
      await event(socket, 'open');
      expect(phone().running.sockets.has(socket)).toBe(true);
      const closed = event(socket, 'close');
      killApp();
      await closed;
    });

    it('cannot connect to an outside host, which is reported', async () => {
      const socket = new WebSocket('wss://example.com/graphql');
      await event(socket, 'error');
      expect(phone().refused).toEqual(['example.com']);
    });

    it('is cut when the phone goes offline, and connects again once it is back', async () => {
      const url = `ws://localhost:${await live()}/`;
      const socket = new WebSocket(url);
      await event(socket, 'open');
      setOnline(true);
      expect(socket.readyState).toBe(WebSocket.OPEN);
      const closed = event(socket, 'close');
      setOnline(false);
      await closed;
      await event(new WebSocket(url), 'error');
      setOnline(true);
      await event(new WebSocket(url), 'open');
    });

    it('is cut when nothing connects any more, and cannot connect again', async () => {
      const url = `ws://localhost:${await live()}/`;
      const socket = new WebSocket(url);
      await event(socket, 'open');
      const closed = event(socket, 'close');
      breakNetwork(['down'], [{ effect: 'refuse' }]);
      await closed;
      await event(new WebSocket(url), 'error');
      // The fault is the backend's: the address itself is one the phone may reach.
      expect(phone().refused).toEqual([]);
    });
  });
});

describe('an app that has ended', () => {
  it('reaches nothing while it is cleared away, and hears of nothing', async () => {
    phone().running.ended = true;
    const port = await serve((_request, response) => void response.end());
    expect(await outcome(fetch(`http://localhost:${port}/`))).toBe('nothing');
    const heard = jest.fn();
    const socket = new WebSocket('wss://example.com/');
    socket.addEventListener('error', heard);
    await moment();
    expect(phone().refused).toEqual([]);
    expect(phone().running.sockets.size).toBe(0);
  });
});

describe('the app’s timers', () => {
  it('run once or again and again, with what they were given', async () => {
    const [once, again] = [jest.fn(), jest.fn()];
    setTimeout(once, 1, 'a', 'b');
    const handle = setInterval(again, 5, 'c');
    await moment(60);
    clearInterval(handle);
    expect(once.mock.calls).toEqual([['a', 'b']]);
    expect(again.mock.calls.length).toBeGreaterThan(1);
    expect(again).toHaveBeenLastCalledWith('c');
  });

  it('end with the app, those that run once, those that repeat and those that run next', async () => {
    const run = jest.fn();
    setTimeout(run, 5);
    setInterval(run, 5);
    setImmediate(run);
    killApp();
    await moment(30);
    expect(run).not.toHaveBeenCalled();
  });

  it('run next with what they were given, unless they were cleared', async () => {
    const run = jest.fn();
    setImmediate(run, 'a', 'b');
    clearImmediate(setImmediate(run, 'never'));
    await moment();
    expect(run.mock.calls).toEqual([['a', 'b']]);
    expect(phone().running.timers.size).toBe(0);
  });

  it('are what the app is about to do, until they ran or were cleared', async () => {
    const { due } = phone().running;
    const before = due.size;
    const from = Date.now();
    const handle = setTimeout(() => {}, 1000);
    expect((due.get(handle) as number) - from).toBeGreaterThanOrEqual(1000);
    clearTimeout(handle);
    setTimeout(() => {});
    expect(due.size).toBe(before + 1);
    await moment();
    expect(due.size).toBe(before);
  });
});

describe('a promise the app rejected and nobody handled', () => {
  it('leaves the app running; the phone keeps what was thrown', async () => {
    void Promise.reject(new TypeError('forgotten'));
    void Promise.reject({ code: 7 });
    await moment();
    expect(phone().uncaught).toEqual(['TypeError: forgotten', '{"code":7}']);
  });

  it('is the test runner’s to hear of again once the phone is put away', () => {
    const machine = runInThisContext('process') as NodeJS.Process;
    const before = machine.rawListeners('unhandledRejection');
    expect(before.length).toBeGreaterThan(0);
    const putAway = installRejections();
    expect(machine.rawListeners('unhandledRejection')).not.toEqual(before);
    putAway();
    expect(machine.rawListeners('unhandledRejection')).toEqual(before);
  });
});
