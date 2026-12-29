import { createReadStream, existsSync, statSync } from 'node:fs';
import {
  request as ask,
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import { connect } from 'node:net';
import path from 'node:path';
import { answerForAbsent } from '../domain/absent-fields.mts';

/*
 * Serves an app's web build and passes its requests to the story proxy, which has the backend
 * under test behind it (`story-contract/network`), all on one address, so the page needs no
 * other host.
 */

const HOST = '127.0.0.1';

const TYPES: Readonly<Record<string, string>> = {
  '.js': 'text/javascript',
  '.wasm': 'application/wasm',
  '.ttf': 'font/ttf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
};

export type ServedApp = {
  readonly rootDir: string;
  /** The page itself. */
  readonly html: string;
  /** The bundle it loads. */
  readonly bundle: string;
  /** Folders the fonts are in, absolute; the first that has one is taken. */
  readonly fontFolders: readonly string[];
  /** Files the app asks for by an address of its own: the path, and the file, absolute. */
  readonly files: Readonly<Record<string, string>>;
  /** The port of the story proxy, or of the backend itself. */
  readonly backend: number;
  /** Fields the backend under test does not have (../domain/absent-fields.mts). */
  readonly absent: readonly string[];
  /** What the app answers in the backend's place to a GraphQL request; null for none. */
  readonly answer: (body: string) => unknown;
};

const send = (response: ServerResponse, file: string): void => {
  if (!statSync(file, { throwIfNoEntry: false })?.isFile()) {
    response.writeHead(404).end(`no ${file}`);
    return;
  }
  const type = TYPES[path.extname(file)] ?? 'application/octet-stream';
  response.writeHead(200, { 'content-type': type, 'cache-control': 'max-age=600' });
  createReadStream(file).pipe(response);
};

/** The asset the bundle names, the sharpest of its sizes: `/assets/app/x/logo.png`. */
const assetFile = (rootDir: string, url: URL): string => {
  const named = url.searchParams.get('unstable_path') ?? url.pathname.slice('/assets/'.length);
  const file = path.join(rootDir, path.normalize(`/${decodeURIComponent(named)}`));
  const { dir, name, ext } = path.parse(file);
  const sizes = ['@3x', '@2x', ''].map((size) => path.join(dir, `${name}${size}${ext}`));
  return sizes.find((size) => existsSync(size)) ?? file;
};

/** Where a font is, or null when none of the folders has it. */
export const fontFile = (folders: readonly string[], name: string): string | null =>
  folders.map((folder) => path.join(folder, name)).find((file) => existsSync(file)) ?? null;

const staticFile = (url: URL, app: ServedApp): string | null => {
  const { pathname } = url;
  if (pathname === '/app.js') return app.bundle;
  if (pathname.startsWith('/assets/')) return assetFile(app.rootDir, url);
  if (!pathname.startsWith('/fonts/')) return app.files[pathname] ?? null;
  const name = path.basename(decodeURIComponent(pathname));
  return fontFile(app.fontFolders, name) ?? name;
};

const bodyOf = async (request: IncomingMessage): Promise<Buffer> => {
  const parts: Buffer[] = [];
  for await (const part of request) parts.push(part as Buffer);
  return Buffer.concat(parts);
};

type Passed = {
  readonly request: IncomingMessage;
  readonly response: ServerResponse;
  readonly body: Buffer;
  /**
   * What the page gets in place of the backend's answer, once there is one; null for none. The
   * backend is asked all the same, so a story that breaks the network breaks these requests too.
   */
  readonly instead: unknown;
};

const toBackend = (backend: number, { request, response, body, instead }: Passed): void => {
  const { 'transfer-encoding': _chunked, ...headers } = request.headers;
  const onward = ask(
    {
      host: HOST,
      port: backend,
      method: request.method,
      path: request.url,
      headers: { ...headers, host: `localhost:${backend}`, 'content-length': body.length },
    },
    (answer) => {
      if (instead !== null) {
        answer.resume();
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(JSON.stringify(instead));
        return;
      }
      response.writeHead(answer.statusCode as number, answer.headers);
      answer.pipe(response);
    },
  );
  // What a story breaks, the proxy drops or never answers, and the app is to see just that.
  onward.on('error', () => request.socket.destroy());
  response.on('close', () => onward.destroy());
  onward.end(body);
};

/** The app's subscriptions: a web socket, passed on as it is. */
const passSockets = (server: Server, backend: number): void => {
  server.on('upgrade', (request, socket, head) => {
    const onward = connect(backend, HOST, () => {
      const headers = Object.entries({ ...request.headers, host: `localhost:${backend}` });
      const lines = headers.map(([name, value]) => `${name}: ${value}`);
      onward.write(`${request.method} ${request.url} HTTP/1.1\r\n${lines.join('\r\n')}\r\n\r\n`);
      onward.write(head);
      onward.pipe(socket).pipe(onward);
    });
    onward.on('error', () => socket.destroy());
    socket.on('error', () => onward.destroy());
  });
};

/** What the backend under test cannot answer, answered here; null for the rest. */
const answered = (app: ServedApp, body: string): unknown =>
  answerForAbsent(body, app.absent) ?? app.answer(body);

export const webServer = (app: ServedApp): Server => {
  const server = createServer(async (request, response) => {
    const url = new URL(request.url as string, 'http://page');
    if (url.pathname === '/') {
      response.writeHead(200, { 'content-type': 'text/html' }).end(app.html);
      return;
    }
    const file = staticFile(url, app);
    if (file !== null) {
      send(response, file);
      return;
    }
    const body = await bodyOf(request);
    const instead = url.pathname === '/graphql' ? answered(app, body.toString()) : null;
    toBackend(app.backend, { request, response, body, instead });
  });
  passSockets(server, app.backend);
  return server;
};
