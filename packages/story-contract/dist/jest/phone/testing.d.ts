import { type RequestListener, type Server } from 'node:http';
/** A phone as it leaves the shop, and an app the system ends, as one with a wallet open. */
export { factoryReset, killApp } from './phone';
/** A phone out of the box, of the kind this run is for. */
export declare const outOfTheBox: () => void;
/** What the app imports, loaded by a start of the app of its own. */
export declare const startWith: (library: string) => any;
export declare const moment: (ms?: number) => Promise<void>;
/** What a call answers, or 'nothing' when it stays without an answer for as long as is waited. */
export declare const outcome: (call: Promise<unknown>) => Promise<unknown>;
/** A server on this computer, at a port the system picks. Returns its port. */
export declare const serve: (listener: RequestListener, prepare?: (server: Server) => void) => Promise<number>;
/** Every server and what is still connected to one, live updates included. */
export declare const closeServers: () => Promise<void>;
