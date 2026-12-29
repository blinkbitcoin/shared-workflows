import {
  createServer,
  type IncomingMessage,
  request,
  type Server,
  type ServerResponse,
} from 'node:http';
import { type AddressInfo, connect, type Socket } from 'node:net';
import { type Duplex, pipeline } from 'node:stream';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  cutsConnections,
  operationOf,
  QUIET_LIMIT_MS,
  QUIET_MS,
  type Rule,
  ruleOn,
} from '../domain/network-rules.mts';

/*
 * The story proxy: what an app on an emulator reaches in place of the backend under test.
 * It passes everything through as it is, except what the rules of the moment refuse or hold
 * (domain/network-rules.mts), which is how a story breaks the network without code in the app. The Jest
 * runner's virtual phone applies the same rules itself and does not come through here.
 *
 * It runs beside the service that starts it (`story-contract fixtures`) and never keeps that
 * process alive: neither its port nor a connection still open holds up a stop.
 */
export type StoryProxy = {
  /** The port it listens on, once it does; rejects when it cannot (the port is taken). */
  readonly ready: Promise<number>;
  /** The rules from now on. A request held by the old ones is let go, its connection closed. */
  rules(next: readonly Rule[]): void;
  /**
   * Resolves once no request is on its way to the backend and none has been for `forMs`
   * (QUIET_MS), or at the latest after `withinMs`.
   */
  quiet(forMs?: number, withinMs?: number): Promise<void>;
  close(): Promise<void>;
};

type Upstream = { readonly host: string; readonly port: number };

/**
 * An outside server the proxy plays itself under a path of its own: its answer
 * for a path, or null for a path that is the backend's. It is another service than
 * the backend, so the backend's faults do not reach it.
 */
export type Played = (path: string) => { status: number; body: unknown } | null;

/** What the proxy keeps between requests. */
type State = {
  rules: readonly Rule[];
  /** The connections of requests a rule holds: no answer comes until the rules change. */
  readonly held: Set<Duplex>;
  /** The upgraded connections: the live updates' WebSockets. */
  readonly live: Set<Duplex>;
  /** The requests passed on and not yet answered in full, and when that number last changed. */
  onTheirWay: number;
  changed: number;
};

type Exchange = { readonly asked: IncomingMessage; readonly answer: ServerResponse };

const moved = (state: State, by: number): void => {
  state.onTheirWay += by;
  state.changed = Date.now();
};

const drop = (sockets: Set<Duplex>): void => {
  for (const socket of sockets) socket.destroy();
};

const reply = (answer: ServerResponse, status: number, body: unknown): void => {
  answer.writeHead(status, { 'content-type': 'application/json' });
  answer.end(JSON.stringify(body));
};

const passOn = (
  state: State,
  { host, port }: Upstream,
  { asked, answer, body }: Exchange & { readonly body: Buffer },
): void => {
  const { method, url, headers } = asked;
  const sent = request({ host, port, method, path: url, headers }, (got) => {
    answer.writeHead(got.statusCode as number, got.headers);
    // One that dies on either side ends the other: a phone sees the answer break off.
    pipeline(got, answer, () => {});
  });
  // No backend there: the app gets what it would without the proxy, a dropped connection.
  sent.on('error', () => asked.socket.destroy());
  // The app gave up before it had all of the answer: nobody is there for the rest.
  answer.once('close', () => {
    if (!answer.writableFinished) sent.destroy();
  });
  sent.once('socket', (socket) => socket.unref());
  moved(state, 1);
  sent.once('close', () => moved(state, -1));
  sent.end(body);
};

const hold = ({ held }: State, socket: Duplex): void => {
  held.add(socket);
  socket.once('close', () => held.delete(socket));
};

/** Does to a request what the rules of the moment say, once all of it is here. */
const serve = (state: State, upstream: Upstream, { asked, answer }: Exchange): void => {
  const chunks: Buffer[] = [];
  asked.on('data', (chunk: Buffer) => chunks.push(chunk));
  asked.on('end', () => {
    const body = Buffer.concat(chunks);
    const rule = ruleOn(state.rules, operationOf(body.toString()));
    if (rule === null) passOn(state, upstream, { asked, answer, body });
    else if (rule.effect === 'answer') reply(answer, 200, rule.answer);
    else if (rule.effect === 'hold') hold(state, asked.socket);
    else asked.socket.destroy();
  });
};

/** An upgraded connection (the live updates' WebSocket) is carried as bytes, both ways. */
const carry = (
  { live }: State,
  upstream: Upstream,
  { asked, socket, head }: { asked: IncomingMessage; socket: Duplex; head: Buffer },
): void => {
  const backend = connect(upstream.port, upstream.host, () => {
    const headers = asked.rawHeaders
      .map((value, index) => (index % 2 === 0 ? `${value}: ` : `${value}\r\n`))
      .join('');
    backend.write(`${asked.method} ${asked.url} HTTP/1.1\r\n${headers}\r\n`);
    backend.write(head);
    socket.pipe(backend);
    backend.pipe(socket);
  });
  backend.unref();
  live.add(socket);
  const end = () => {
    live.delete(socket);
    socket.destroy();
    backend.destroy();
  };
  for (const side of [socket, backend]) side.on('close', end).on('error', end);
};

const listening = (server: Server, port: number): Promise<number> =>
  new Promise((resolve, reject) => {
    server.once('error', reject);
    server.on('connection', (socket: Socket) => socket.unref());
    server.listen(port, '127.0.0.1', () => resolve((server.address() as AddressInfo).port));
    server.unref();
  });

const atRest = (): State => ({
  rules: [],
  held: new Set(),
  live: new Set(),
  onTheirWay: 0,
  changed: Date.now(),
});

export const startProxy = (
  port: number,
  upstream: Upstream,
  plays: Played = () => null,
): StoryProxy => {
  const state = atRest();
  const busy = (forMs: number) => state.onTheirWay > 0 || Date.now() - state.changed < forMs;
  const server = createServer((asked, answer) => {
    const played = plays((asked.url as string).split('?')[0] as string);
    if (played) reply(answer, played.status, played.body);
    else serve(state, upstream, { asked, answer });
  });
  server.on('upgrade', (asked, socket, head) => {
    if (cutsConnections(state.rules)) socket.destroy();
    else carry(state, upstream, { asked, socket, head });
  });
  return {
    ready: listening(server, port),
    rules: (next) => {
      state.rules = next;
      drop(state.held);
      if (cutsConnections(next)) drop(state.live);
    },
    quiet: async (forMs = QUIET_MS, withinMs = QUIET_LIMIT_MS) => {
      const until = Date.now() + withinMs;
      while (busy(forMs) && Date.now() < until) await sleep(20);
    },
    close: async () => {
      drop(state.held);
      drop(state.live);
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
};
