// The hosts the app knows, answered without leaving this computer. The page may reach its own
// server and nothing else; what the app sends to one of the hosts its settings list goes there
// instead, and a host that is not listed stays out of reach.
import { settings } from './settings.js';
const here = location.origin;
const socket = here.replace(/^http/, 'ws');
/** The computer, as an Android emulator calls it: the app reads its own address from it. */
export const COMPUTER = '10.0.2.2';
const PLAYED = [
    [`http://${COMPUTER}:${location.port}`, here],
    [`ws://${COMPUTER}:${location.port}`, socket],
    ...Object.entries(settings.hosts).map(([from, to]) => [from, (from.startsWith('ws') ? socket : here) + to]),
];
const nearby = (url) => {
    const [from, to] = PLAYED.find(([prefix]) => url.startsWith(prefix)) ?? ['', ''];
    return to + url.slice(from.length);
};
const servers = [];
export const playServer = (server) => void servers.push(server);
/** A request that was made first, in the parts that make one to another address. */
const partsOf = async (made) => {
    const { method, headers, credentials, signal } = made;
    const sent = await made.clone().arrayBuffer();
    const body = sent.byteLength > 0 ? sent : undefined;
    return { method, headers, credentials, signal, body };
};
const webFetch = globalThis.fetch.bind(globalThis);
globalThis.fetch = async (input, init) => {
    const made = input instanceof Request;
    const url = made ? input.url : String(input);
    const asked = made ? { ...(await partsOf(input)), ...init } : init;
    // A server the app plays reads text, which such a request has only as bytes.
    const body = init?.body ?? (made ? (await input.clone().text()) || undefined : undefined);
    for (const server of servers) {
        const answer = server(url, body);
        if (answer !== null)
            return answer;
    }
    return webFetch(nearby(url), asked).catch((error) => {
        // In React Native's words, which the app shows; a browser says "Failed to fetch".
        throw error.name === 'AbortError' ? error : new TypeError('Network request failed');
    });
};
const WebSocketHere = class extends WebSocket {
    constructor(url, protocols) {
        super(nearby(String(url)), protocols);
    }
};
globalThis.WebSocket = WebSocketHere;
const { open } = XMLHttpRequest.prototype;
XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    return open.call(this, method, nearby(String(url)), ...rest);
};
