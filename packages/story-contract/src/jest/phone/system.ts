// What the phone's system does for the app: links, foreground and background, permissions,
// the network, and what the JavaScript engine does with a promise nobody handles.
import { appendFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { runInThisContext } from 'node:vm';
import { answerForAbsent } from '../../domain/absent-fields.mts';
import {
  cutsConnections,
  operationOf,
  QUIET_LIMIT_MS,
  QUIET_MS,
  type Rule,
  ruleOn,
} from '../../domain/network-rules.mts';
import { leaveFor, overTheApp, takerOf } from './outside';
import { diskPath, never, type Phone, phone, strict } from './phone';

const listened = <T>(listeners: Set<T>, listener: T) => {
  listeners.add(listener);
  return { remove: () => void listeners.delete(listener) };
};

/** The library's own look at an address, before it asks the phone (Linking.js, _validateURL). */
const needsAddress = (url: unknown): void => {
  if (typeof url !== 'string') throw new Error(`Invalid URL: should be a string. Was: ${url}`);
  if (url === '') throw new Error('Invalid URL: cannot be empty');
};

/** The app's own link, which the phone hands back to the app that opened it. */
const comesBack = (url: string): void => {
  phone().opened.push(url);
  for (const listener of [...phone().running.linkListeners]) listener({ url });
};

const open = async (url: string): Promise<void> => {
  const taker = takerOf(url);
  if (taker === 'another app') leaveFor(url);
  else if (taker === 'the app') comesBack(url);
  else
    throw new Error(
      phone().platform === 'android'
        ? `Could not open URL '${url}': No Activity found to handle Intent { act=android.intent.action.VIEW dat=${url} }`
        : `Unable to open URL: ${url}`,
    );
};

export const linking = strict('Linking', {
  getInitialURL: async () => phone().launchLink,
  addEventListener: (_type: 'url', listener: (event: { url: string }) => void) =>
    listened(phone().running.linkListeners, listener),
  // Another app, the browser or the dialer takes it (outside.ts); the app only learns that it
  // went, or that nothing on the phone opens it.
  openURL: (url: string) => {
    needsAddress(url);
    return open(url);
  },
  canOpenURL: (url: string) => {
    needsAddress(url);
    return Promise.resolve(takerOf(url) !== null);
  },
  openSettings: async () => leaveFor('settings:'),
  // An iPhone has no intents (Linking.js). Of Android's, the system's own are there to be opened.
  sendIntent: async (action: string) => {
    if (phone().platform === 'ios') throw new Error('Unsupported');
    if (!action.startsWith('android.'))
      throw new Error(`Could not launch Intent with action ${action}.`);
    leaveFor(`intent:${action}`);
  },
});

/** Told by a phone that runs short of memory, which this one never does. */
const nobody = new Set<unknown>();

export const appState = strict('AppState', {
  get currentState() {
    return phone().running.appState;
  },
  isAvailable: true,
  addEventListener: (type: string, listener: (state?: string) => void) => {
    const { appStateListeners, windowListeners } = phone().running;
    const told: Record<string, Set<never>> = {
      change: appStateListeners as Set<never>,
      memoryWarning: nobody as Set<never>,
      ...(windowListeners as unknown as Record<string, Set<never>>),
    };
    const listeners = told[type];
    if (!listeners) throw new Error(`Trying to subscribe to unknown event: ${type}`);
    return listened(listeners, listener as never);
  },
});

const RESULTS = {
  UNAVAILABLE: 'unavailable',
  BLOCKED: 'blocked',
  DENIED: 'denied',
  GRANTED: 'granted',
  LIMITED: 'limited',
} as const;

const names = (platform: string) =>
  new Proxy({}, { get: (_target, name) => `${platform}.permission.${String(name)}` });

/** A phone has the permissions of its own system; it knows nothing of the other's. */
const known = (permission: string): boolean =>
  permission.startsWith('ios.') === (phone().platform === 'ios');
const answerFor = async (permission: string) =>
  known(permission)
    ? (phone().permissions.get(permission) ?? RESULTS.GRANTED)
    : RESULTS.UNAVAILABLE;
/**
 * Looked up and not asked for, a permission refused for good reads as blocked on an iPhone and
 * as no more than denied on Android, which only says "never ask again" to a request.
 */
const lookedUp = async (permission: string) => {
  const answered = await answerFor(permission);
  return answered === RESULTS.BLOCKED && phone().platform === 'android' ? RESULTS.DENIED : answered;
};

export const permissions = strict('react-native-permissions', {
  __esModule: true,
  RESULTS,
  PERMISSIONS: { ANDROID: names('android'), IOS: names('ios') },
  check: lookedUp,
  request: answerFor,
  openSettings: async () => leaveFor('settings:'),
});

/**
 * The network as the app meets it: requests that go out, or fail the way React Native's
 * fetch fails with no connection, a TypeError reading "Network request failed".
 *
 * Sealed: the app reaches the local backend and nothing else. A request to any other host
 * fails as an unreachable host does, and is kept for the test to report.
 */
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1']);
/** An Android emulator's own name for the computer it runs on. To an iPhone it is any address. */
const EMULATORS_HOST = '10.0.2.2';
const NO_CONNECTION = 'Network request failed';

type Holder = {
  fetch: typeof fetch;
  WebSocket: typeof WebSocket;
  setTimeout: typeof setTimeout;
  setInterval: typeof setInterval;
  clearTimeout: typeof clearTimeout;
  setImmediate: typeof setImmediate;
  clearImmediate: typeof clearImmediate;
  __phoneFetch?: typeof fetch;
  __phoneTimers?: { setTimeout: typeof setTimeout; clear: (handle: unknown) => void };
};

/**
 * A run may keep every address the app asked for and where the request went, one line each,
 * in the file STORY_NETWORK_LOG names: the proof that nothing left the computer.
 */
const noted = (asked: string, went: string, what: string): void => {
  const file = process.env.STORY_NETWORK_LOG;
  if (file)
    appendFileSync(
      file,
      `${phone().build} ${phone().platform} ${asked.split('?')[0]}${what} -> ${went}\n`,
    );
};

/** Where a request really goes, or null when the phone cannot reach it. */
const route = (address: string, what = ''): URL | null => {
  const url = routed(address);
  noted(
    address,
    url ? url.origin : phone().online ? 'no answer: not sent' : 'no answer: the phone is offline',
    what,
  );
  return url;
};

const routed = (address: string): URL | null => {
  // An address a local server stands in for never leaves the computer.
  const stood = Object.entries(phone().standIns).find(([start]) => address.startsWith(start));
  const url = new URL(stood ? stood[1] + address.slice(stood[0].length) : address);
  if (url.hostname === EMULATORS_HOST && phone().platform === 'android') url.hostname = '127.0.0.1';
  if (!LOCAL_HOSTS.has(url.hostname)) {
    const allowed = phone().reachable.some((host) =>
      host.startsWith('.') ? url.hostname.endsWith(host) : url.hostname === host,
    );
    if (allowed) return phone().online ? url : null;
    if (!phone().unreachable.has(url.hostname)) phone().refused.push(url.host);
    return null;
  }
  return phone().online ? url : null;
};

/**
 * What a story breaks between the app and the backend from now on (phone().faults). When
 * nothing connects any more, the connections that were open go too, as they do when a
 * server goes down.
 */
export const breakNetwork = (faults: readonly string[], rules: readonly Rule[]): void => {
  phone().faults = { names: faults, rules };
  if (cutsConnections(rules)) for (const socket of phone().running.sockets) socket.close();
};

/**
 * Resolves once the app has no request on its way and has had none for a while, or at the
 * latest after the limit: when a fault may come on (domain/network-rules.mts, QUIET_MS; the
 * story proxy waits the same way for an app on an emulator).
 */
export const networkQuiet = async (): Promise<void> => {
  const until = Date.now() + QUIET_LIMIT_MS;
  let busy = Date.now();
  while (Date.now() < until) {
    if (phone().running.requests.size > 0) busy = Date.now();
    else if (Date.now() - busy >= QUIET_MS) return;
    await new Promise((resolve) => host().setTimeout(resolve, 20));
  }
};

/** What the faults that are on do to a request for a local server, which is the backend. */
const faultOn = (url: URL, body: string) =>
  LOCAL_HOSTS.has(url.hostname) ? ruleOn(phone().faults.rules, operationOf(body)) : null;

/** A request no answer comes to: it ends only when the app gives it up. */
const held = (signal: AbortSignal): Promise<Response> =>
  new Promise((_resolve, reject) => {
    if (signal.aborted) reject(signal.reason);
    signal.addEventListener('abort', () => reject(signal.reason));
  });

/**
 * The computer's own fetch and timers, for the test itself: never the app's. They are kept
 * when the phone's take their place (installNetwork, installTimers), before any app starts.
 */
export const host = () => {
  const { __phoneFetch, __phoneTimers } = globalThis as unknown as Required<Holder>;
  return { fetch: __phoneFetch, setTimeout: __phoneTimers.setTimeout };
};

/**
 * React Native's Alert: a dialog the phone draws over the app, until one of its buttons is
 * tapped. With no buttons given it has one, "OK". Only Android has a dialog that Back or a
 * tap outside can close, and only when it was asked to be. Android's has room for three
 * buttons and names the last "OK" when the app did not (Alert.js).
 */
const OK = 'OK';
const buttonsOf = <Button extends { text?: string }>(given: Button[]) =>
  phone().platform === 'android'
    ? given
        .slice(0, 3)
        .map((button, at, shown) =>
          at === shown.length - 1 ? { ...button, text: button.text || OK } : button,
        )
    : given;

export const alert = strict('Alert', {
  alert: (
    title?: string,
    message?: string,
    buttons?: { text?: string; onPress?: () => void }[],
    options?: { cancelable?: boolean; onDismiss?: () => void },
  ) => {
    const android = phone().platform === 'android';
    // An empty list is a list to Android, which then draws no button.
    const given = buttons && (android || buttons.length > 0) ? buttons : [{ text: OK }];
    overTheApp({
      title: title ?? '',
      message: message ?? '',
      buttons: buttonsOf<{ text?: string; onPress?: () => void }>(given).map((button) => ({
        text: button.text ?? '',
        onPress: button.onPress,
      })),
      cancelable: android && options?.cancelable === true,
      onDismiss: options?.onDismiss,
    });
  },
});

/**
 * The share sheet: the phone's own window over the app, reading what is to be shared. Nobody
 * picks an app to share with on the virtual phone, so it stays up until it is closed (Back on
 * Android, its close button on an iPhone), and nothing was shared.
 */
const openShareSheet = (reads: (string | undefined)[], closed: () => void): void => {
  const close = { text: 'Close', onPress: closed };
  const [message = '', ...details] = reads.filter((text): text is string => Boolean(text));
  overTheApp({
    title: '',
    message,
    details,
    buttons: phone().platform === 'ios' ? [close] : [],
    cancelable: true,
    onDismiss: closed,
  });
};

/**
 * React Native's Share. Android answers "shared" as soon as the sheet is up, whatever the
 * person then does, and shows the message alone; an iPhone answers when the sheet closes.
 */
export const share = strict('Share', {
  sharedAction: 'sharedAction',
  dismissedAction: 'dismissedAction',
  share: (content: { title?: string; message?: string; url?: string }, _options?: object) => {
    if (typeof content?.message !== 'string' && typeof content?.url !== 'string')
      throw new Error('Invariant Violation: At least one of URL or message is required');
    const run = phone().running;
    return new Promise<{ action: string; activityType: null }>((resolve) => {
      if (phone().platform === 'android') {
        openShareSheet([content.message], () => {});
        resolve({ action: 'sharedAction', activityType: null });
        return;
      }
      openShareSheet([content.message, content.url], () => {
        if (phone().running === run) resolve({ action: 'dismissedAction', activityType: null });
      });
    });
  },
});

type SharedFile = {
  message?: string;
  url?: string;
  urls?: string[];
  filename?: string;
  failOnCancel?: boolean;
};

/** What the sheet reads of a link or a file: a web link whole, a file by its name. */
const sharedName = (url: string, filename?: string): string => {
  if (/^https?:/i.test(url)) return url;
  return filename ?? (url.startsWith('data:') ? '' : url.slice(url.lastIndexOf('/') + 1));
};

/**
 * react-native-share: the same sheet, for a message with a file or a link. It answers when
 * the sheet closes: closed without sharing is an error, unless the app asked for an answer
 * instead (failOnCancel: false).
 */
const sharing = strict('react-native-share', {
  open: (options: SharedFile) => {
    const run = phone().running;
    const links = options.urls ?? (options.url ? [options.url] : []);
    return new Promise<{ success: boolean; dismissedAction: boolean; message: string | null }>(
      (resolve, reject) => {
        openShareSheet(
          [options.message, ...links.map((url) => sharedName(url, options.filename))],
          () => {
            if (phone().running !== run) return;
            if (options.failOnCancel ?? true) reject(new Error('User did not share'));
            else
              resolve({
                success: false,
                dismissedAction: true,
                message: phone().platform === 'android' ? 'CANCELED' : null,
              });
          },
        );
      },
    );
  },
});
export const shareLibrary = strict('react-native-share', { __esModule: true, default: sharing });

/** Which GraphQL operation a request body asks for, for a failure's message. */
const asking = (body: string): string => {
  try {
    const { operationName } = JSON.parse(body) as { operationName?: string };
    return operationName ? ` (${operationName})` : '';
  } catch {
    return '';
  }
};

/** One request as the app made it, whichever way: read once, for each address it is sent to. */
type Sent = {
  address: string;
  method: string;
  headers: Headers;
  body: ArrayBuffer | null;
  /** The body as text, which says what is asked: a GraphQL operation, a field. */
  text: string;
  signal: AbortSignal;
};

const readOnce = async (target: string | URL | Request, init?: RequestInit): Promise<Sent> => {
  const request = new Request(target, init);
  const body = request.body === null ? null : await request.arrayBuffer();
  return {
    address: request.url,
    method: request.method,
    headers: request.headers,
    body,
    text: body === null ? '' : Buffer.from(body).toString(),
    signal: request.signal,
  };
};

/** An answer that says where it came from, as the app asked for it: a caller may read that. */
const from = (address: string, response: Response): Response =>
  Object.defineProperty(response, 'url', { value: address });

const json = (address: string, body: unknown, status = 200): Response =>
  from(
    address,
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }),
  );

/** What an outside server the test plays itself answers, or null when none plays this request. */
const playedAnswer = ({ address, method, text }: Sent): Response | null => {
  const server = Object.entries(phone().servers).find(([start]) => address.startsWith(start))?.[1];
  const told = server?.({ method, url: new URL(address), body: text });
  return told ? json(address, told.body, told.status) : null;
};

/** What a call over the network brings, or fails with: a phone's fetch says no more than this. */
const reached = async <T>({ signal }: Sent, call: Promise<T>): Promise<T> => {
  try {
    return await call;
  } catch (error) {
    // The app's own abort is the app's to see; anything else is the connection failing.
    if (signal.aborted) throw error;
    // oxlint-disable-next-line preserve-caught-error -- as above
    throw new TypeError(NO_CONNECTION);
  }
};

/**
 * What an address that names no host holds: itself (`data:`, `blob:`), or a file of the app's,
 * on this phone's own disk. Null is an address the network is asked for.
 */
const heldHere = async (sent: Sent): Promise<Response | null> => {
  const { address } = sent;
  if (/^(data|blob):/.test(address)) return host().fetch(address);
  if (!address.startsWith('file:')) return null;
  const path = diskPath(decodeURIComponent(new URL(address).pathname));
  const file = await reached(sent, readFile(path));
  return from(address, new Response(new Uint8Array(file)));
};

const MOVED = [301, 302, 303, 307, 308];
/** As many as Android's own client follows (OkHttp's MAX_FOLLOW_UPS), and an iPhone about as many. */
const MOST_MOVES = 20;
/** What says who the app is, and goes to no other server than the one it was meant for. */
const PRIVATE = ['authorization', 'cookie', 'proxy-authorization'];
const ABOUT_THE_BODY = ['content-type', 'content-length', 'content-encoding', 'content-language'];

/** The request an answer sends on to another address, or null for an answer that is the last. */
const sentOn = (sent: Sent, answer: Response): Sent | null => {
  const location = answer.headers.get('location');
  const address = location === null ? null : URL.parse(location, sent.address);
  if (!MOVED.includes(answer.status) || address === null) return null;
  const headers = new Headers(sent.headers);
  if (address.origin !== new URL(sent.address).origin)
    for (const name of PRIVATE) headers.delete(name);
  const asks =
    (answer.status === 303 && sent.method !== 'HEAD') ||
    (answer.status < 303 && sent.method === 'POST');
  if (!asks) return { ...sent, address: address.href, headers };
  for (const name of ABOUT_THE_BODY) headers.delete(name);
  return { ...sent, address: address.href, headers, method: 'GET', body: null, text: '' };
};

/**
 * One request to one address, and what comes back from there. The phone's own rules come
 * first, in this order: what the test plays, where the app may go at all, the story's faults,
 * the fields the backend lacks.
 */
const answerTo = async (sent: Sent, run: Phone['running'], ended: AbortController) => {
  const { address, method, headers, body, text } = sent;
  const played = phone().online ? playedAnswer(sent) : null;
  if (played) {
    noted(address, 'played by the test', asking(text));
    return played;
  }
  const url = route(address, asking(text));
  if (!url) throw new TypeError(NO_CONNECTION);
  const fault = faultOn(url, text);
  if (fault?.effect === 'refuse') throw new TypeError(NO_CONNECTION);
  if (fault?.effect === 'hold') {
    // Nobody works on it any more, so it is not on its way.
    run.requests.delete(ended);
    return held(sent.signal);
  }
  if (fault?.effect === 'answer') {
    noted(address, 'answered by a network fault', asking(text));
    return json(address, fault.answer);
  }
  const signal = AbortSignal.any([ended.signal, sent.signal]);
  // What the backend under test does not have is asked of nobody (domain/absent-fields.mts).
  const absent = answerForAbsent(text, phone().absent);
  if (absent !== null) {
    // The answer stands in for the backend's, so it needs a backend that can be reached.
    // The phone's own faults were applied above; behind the story proxy only the proxy
    // knows, so it is asked: a connection it refuses fails this request as any other.
    if (phone().throughProxy)
      await reached(sent, host().fetch(url.origin, { method: 'HEAD', signal }));
    return json(address, absent);
  }
  // Where an answer sends the request on to is for the phone to decide, not for Node.
  const answer = await reached(
    sent,
    host().fetch(url.href, { method, headers, body, signal, redirect: 'manual' }),
  );
  if (answer.status >= 400)
    phone().failed.push(`${answer.status} ${url.host}${url.pathname}${asking(text)}`);
  if (sentOn(sent, answer)) return answer;
  if (!LOCAL_HOSTS.has(url.hostname)) {
    // Read as it comes in: what a test lets the app ask outside may never end. It ends with the app.
    run.answers.add({ close: () => ended.abort() });
    return from(address, answer);
  }
  // React Native's fetch answers once the whole of the answer is there.
  const whole = await reached(sent, answer.arrayBuffer());
  const { status, statusText, headers: given } = answer;
  return from(
    address,
    new Response(whole.byteLength > 0 ? whole : null, { status, statusText, headers: given }),
  );
};

/** Follows a request from address to address, each asked for as if the app had asked itself. */
const followed = async (first: Sent, run: Phone['running'], ended: AbortController) => {
  let sent: Sent | null = first;
  for (let moves = 0; sent && moves <= MOST_MOVES; moves += 1) {
    const answer: Response = await answerTo(sent, run, ended);
    sent = sentOn(sent, answer);
    if (!sent) return answer;
    await answer.body?.cancel();
  }
  throw new TypeError(NO_CONNECTION);
};

export const installNetwork = (): void => {
  const holder = globalThis as unknown as Holder;
  if (holder.__phoneFetch) return;
  holder.__phoneFetch = holder.fetch;
  holder.fetch = async (target: string | URL | Request, init?: RequestInit) => {
    const run = phone().running;
    if (run.ended) return never<Response>();
    const ended = new AbortController();
    run.requests.add(ended);
    try {
      const sent = await readOnce(target, init);
      const answer = (await heldHere(sent)) ?? (await followed(sent, run, ended));
      if (phone().running !== run) return await never<Response>();
      sent.signal.throwIfAborted();
      return answer;
    } catch (error) {
      if (phone().running !== run) return never<Response>();
      throw error;
    } finally {
      run.requests.delete(ended);
    }
  };

  const RealSocket = holder.WebSocket;
  // A refused connection: nothing listens on the discard port, so the socket errors as one
  // to an unreachable server does.
  const NOWHERE = 'ws://127.0.0.1:9';
  holder.WebSocket = class PhoneSocket extends RealSocket {
    constructor(address: string | URL, protocols?: string | string[]) {
      const { running } = phone();
      if (running.ended) {
        super(NOWHERE, protocols);
        // Nobody is left to hear that it did not connect.
        this.addEventListener = () => {};
        return;
      }
      const url = route(String(address));
      const cut =
        url !== null && LOCAL_HOSTS.has(url.hostname) && cutsConnections(phone().faults.rules);
      super(url && !cut ? url.href : NOWHERE, protocols);
      running.sockets.add(this);
    }
  };
};

/** The app's timers end with its process, as a killed app's do. */
export const installTimers = (): void => {
  const holder = globalThis as unknown as Holder;
  if (holder.__phoneTimers) return;
  const realTimeout = holder.setTimeout;
  const realInterval = holder.setInterval;
  const realImmediate = holder.setImmediate;
  const [endTimer, endImmediate] = [clearTimeout, clearImmediate];
  const immediates = new WeakSet<object>();
  holder.__phoneTimers = {
    setTimeout: realTimeout,
    clear: (handle) =>
      immediates.has(handle as object) ? endImmediate(handle as never) : endTimer(handle as never),
  };
  const tracked = (real: typeof setTimeout, once: boolean) =>
    ((callback: (...args: unknown[]) => void, ms?: number, ...args: unknown[]) => {
      const run = phone().running;
      const handle: unknown = real(
        (...given: unknown[]) => {
          if (once) run.timers.delete(handle);
          run.due.delete(handle);
          callback(...given);
        },
        ms,
        ...args,
      );
      run.timers.add(handle);
      // What the app has timed is what it is about to do: a story's key waits for the next of it.
      if (once) run.due.set(handle, Date.now() + (Number(ms) || 0));
      return handle;
    }) as unknown as typeof setTimeout;
  holder.setTimeout = tracked(realTimeout, true);
  holder.setInterval = tracked(
    realInterval as unknown as typeof setTimeout,
    false,
  ) as unknown as typeof setInterval;
  // What is to run next is timed as well: React's own work, for one, which ends with the app.
  holder.setImmediate = ((callback: (...args: unknown[]) => void, ...args: unknown[]) => {
    const { timers } = phone().running;
    const handle = realImmediate(() => {
      timers.delete(handle);
      callback(...args);
    });
    immediates.add(handle);
    timers.add(handle);
    return handle;
  }) as unknown as typeof setImmediate;
  const realClearImmediate = holder.clearImmediate;
  holder.clearImmediate = (handle) => {
    phone().running.timers.delete(handle);
    realClearImmediate(handle as never);
  };
  // A timer the app cleared is no longer due.
  const realClear = holder.clearTimeout;
  holder.clearTimeout = ((handle?: unknown) => {
    phone().running.due.delete(handle);
    realClear(handle as never);
  }) as typeof clearTimeout;
};

/**
 * A promise the app rejected and nobody in it handles. React Native reports one and carries
 * on (Libraries/promiseRejectionTrackingOptions.js: `handleException(error, false)`, not
 * fatal, in a debug build; a store build does not even look), so the app stays as it is and
 * the phone keeps the report. Jest would fail the test that happened to run for it, which is
 * not what a phone does: its listeners step aside while the phone's is in place.
 *
 * The listener is on the computer's own process: the `process` a test file sees is Jest's
 * copy, which is never told of a rejection. Returns what puts Jest's listeners back.
 */
export const installRejections = (): (() => void) => {
  const machine = runInThisContext('process') as NodeJS.Process;
  const theirs = machine.rawListeners('unhandledRejection');
  const report = (reason: unknown): void => {
    // An error reads as its name and message; anything else thrown, as what it holds.
    const text = String(reason);
    phone().uncaught.push(text === '[object Object]' ? JSON.stringify(reason) : text);
  };
  machine.removeAllListeners('unhandledRejection');
  machine.on('unhandledRejection', report);
  return () => {
    machine.removeListener('unhandledRejection', report);
    for (const listener of theirs)
      machine.on('unhandledRejection', listener as (...args: unknown[]) => void);
  };
};

// Android's own permission dialogs, answered from the same list as react-native-permissions.
// On an iPhone React Native refuses every one of them itself (PermissionsAndroid.js).
const ANDROID_RESULTS = {
  GRANTED: 'granted',
  DENIED: 'denied',
  NEVER_ASK_AGAIN: 'never_ask_again',
} as const;
const androidAnswer = async (permission: string) => {
  if (phone().platform === 'ios') return ANDROID_RESULTS.DENIED;
  const answered = phone().permissions.get(permission) ?? RESULTS.GRANTED;
  if (answered === RESULTS.GRANTED) return ANDROID_RESULTS.GRANTED;
  return answered === RESULTS.BLOCKED ? ANDROID_RESULTS.NEVER_ASK_AGAIN : ANDROID_RESULTS.DENIED;
};

export const permissionsAndroid = strict('PermissionsAndroid', {
  RESULTS: ANDROID_RESULTS,
  PERMISSIONS: new Proxy({}, { get: (_target, name) => `android.permission.${String(name)}` }),
  check: async (permission: string) =>
    (await androidAnswer(permission)) === ANDROID_RESULTS.GRANTED,
  request: androidAnswer,
  requestMultiple: async (wanted: string[]) =>
    phone().platform === 'ios'
      ? {}
      : Object.fromEntries(
          await Promise.all(wanted.map(async (name) => [name, await androidAnswer(name)])),
        ),
});
