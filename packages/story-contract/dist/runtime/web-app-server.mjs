import { createReadStream, existsSync, statSync } from 'node:fs';
import { request as ask, createServer, } from 'node:http';
import { connect } from 'node:net';
import path from 'node:path';
import { answerForAbsent } from '../domain/absent-fields.mjs';
/*
 * Serves an app's web build and passes its requests to the story proxy, which has the backend
 * under test behind it (`story-contract/network`), all on one address, so the page needs no
 * other host.
 */
const HOST = '127.0.0.1';
const TYPES = {
    '.js': 'text/javascript',
    '.wasm': 'application/wasm',
    '.ttf': 'font/ttf',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.gif': 'image/gif',
    '.svg': 'image/svg+xml',
};
const send = (response, file) => {
    if (!statSync(file, { throwIfNoEntry: false })?.isFile()) {
        response.writeHead(404).end(`no ${file}`);
        return;
    }
    const type = TYPES[path.extname(file)] ?? 'application/octet-stream';
    response.writeHead(200, { 'content-type': type, 'cache-control': 'max-age=600' });
    createReadStream(file).pipe(response);
};
/** The asset the bundle names, the sharpest of its sizes: `/assets/app/x/logo.png`. */
const assetFile = (rootDir, url) => {
    const named = url.searchParams.get('unstable_path') ?? url.pathname.slice('/assets/'.length);
    const file = path.join(rootDir, path.normalize(`/${decodeURIComponent(named)}`));
    const { dir, name, ext } = path.parse(file);
    const sizes = ['@3x', '@2x', ''].map((size) => path.join(dir, `${name}${size}${ext}`));
    return sizes.find((size) => existsSync(size)) ?? file;
};
/** Where a font is, or null when none of the folders has it. */
export const fontFile = (folders, name) => folders.map((folder) => path.join(folder, name)).find((file) => existsSync(file)) ?? null;
const staticFile = (url, app) => {
    const { pathname } = url;
    if (pathname === '/app.js')
        return app.bundle;
    if (pathname.startsWith('/assets/'))
        return assetFile(app.rootDir, url);
    if (!pathname.startsWith('/fonts/'))
        return app.files[pathname] ?? null;
    const name = path.basename(decodeURIComponent(pathname));
    return fontFile(app.fontFolders, name) ?? name;
};
const bodyOf = async (request) => {
    const parts = [];
    for await (const part of request)
        parts.push(part);
    return Buffer.concat(parts);
};
const toBackend = (backend, { request, response, body, instead }) => {
    const { 'transfer-encoding': _chunked, ...headers } = request.headers;
    const onward = ask({
        host: HOST,
        port: backend,
        method: request.method,
        path: request.url,
        headers: { ...headers, host: `localhost:${backend}`, 'content-length': body.length },
    }, (answer) => {
        if (instead !== null) {
            answer.resume();
            response.writeHead(200, { 'content-type': 'application/json' });
            response.end(JSON.stringify(instead));
            return;
        }
        response.writeHead(answer.statusCode, answer.headers);
        answer.pipe(response);
    });
    // What a story breaks, the proxy drops or never answers, and the app is to see just that.
    onward.on('error', () => request.socket.destroy());
    response.on('close', () => onward.destroy());
    onward.end(body);
};
/** The app's subscriptions: a web socket, passed on as it is. */
const passSockets = (server, backend) => {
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
const answered = (app, body) => answerForAbsent(body, app.absent) ?? app.answer(body);
export const webServer = (app) => {
    const server = createServer(async (request, response) => {
        const url = new URL(request.url, 'http://page');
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
