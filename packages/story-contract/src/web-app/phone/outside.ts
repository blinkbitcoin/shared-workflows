// The hosts the app knows, answered without leaving this computer. The page may reach its own
// server and nothing else; what the app sends to one of the hosts its settings list goes there
// instead, and a host that is not listed stays out of reach.
import { settings } from './settings.ts';

const here = location.origin;
const socket = here.replace(/^http/, 'ws');

/** The computer, as an Android emulator calls it: the app reads its own address from it. */
export const COMPUTER = '10.0.2.2';

const PLAYED: readonly (readonly [from: string, to: string])[] = [
  [`http://${COMPUTER}:${location.port}`, here],
  [`ws://${COMPUTER}:${location.port}`, socket],
  ...Object.entries(settings.hosts).map(
    ([from, to]) => [from, (from.startsWith('ws') ? socket : here) + to] as const,
  ),
];

const nearby = (url: string): string => {
  const [from, to] = PLAYED.find(([prefix]) => url.startsWith(prefix)) ?? ['', ''];
  return to + url.slice(from.length);
};

/** A server the app's setup plays in the page itself: its answer, or null when it is not asked. */
export type Played = (url: string, body: unknown) => Response | null;
const servers: Played[] = [];
export const playServer = (server: Played): void => void servers.push(server);

/** A request that was made first, in the parts that make one to another address. */
const partsOf = async (made: Request): Promise<RequestInit> => {
  const { method, headers, credentials, signal } = made;
  const sent = await made.clone().arrayBuffer();
  const body = sent.byteLength > 0 ? sent : undefined;
  return { method, headers, credentials, signal, body };
};

const webFetch = globalThis.fetch.bind(globalThis);
globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const made = input instanceof Request;
  const url = made ? input.url : String(input);
  const asked = made ? { ...(await partsOf(input)), ...init } : init;
  // A server the app plays reads text, which such a request has only as bytes.
  const body = init?.body ?? (made ? (await input.clone().text()) || undefined : undefined);
  for (const server of servers) {
    const answer = server(url, body);
    if (answer !== null) return answer;
  }
  return webFetch(nearby(url), asked).catch((error: Error) => {
    // In React Native's words, which the app shows; a browser says "Failed to fetch".
    throw error.name === 'AbortError' ? error : new TypeError('Network request failed');
  });
};

const WebSocketHere = class extends WebSocket {
  constructor(url: string | URL, protocols?: string | string[]) {
    super(nearby(String(url)), protocols);
  }
};
globalThis.WebSocket = WebSocketHere;

const { open } = XMLHttpRequest.prototype;
XMLHttpRequest.prototype.open = function (
  this: XMLHttpRequest,
  method: string,
  url: string | URL,
  ...rest: []
) {
  return open.call(this, method, nearby(String(url)), ...rest);
} as typeof open;
