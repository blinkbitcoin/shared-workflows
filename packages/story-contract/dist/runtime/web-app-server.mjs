import { createReadStream, statSync } from 'node:fs';
import { request as ask, createServer, } from 'node:http';
import { connect } from 'node:net';
import path from 'node:path';
import { pipeline } from 'node:stream';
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
/** The names this computer has for itself. Another one is a page elsewhere, led here by its DNS. */
const HERE = /^(?:localhost|127\.0\.0\.1)(?::\d+)?$/i;
const isForHere = ({ headers }) => HERE.test(headers.host ?? '');
const say = (response, status, text) => {
    response.writeHead(status, { 'content-type': 'text/plain; charset=utf-8' }).end(text);
};
/** A pipe's end is no news here: what broke it is seen by the page, whose connection goes. */
const ended = () => { };
const isFile = (file) => statSync(file, { throwIfNoEntry: false })?.isFile() === true;
/** The asset the bundle names, the sharpest of its sizes: `/assets/app/x/logo.png`. */
const assetFile = ({ rootDir, assetTypes }, url) => {
    const named = url.searchParams.get('unstable_path') ??
        decodeURIComponent(url.pathname.slice('/assets/'.length));
    const { dir, name, ext } = path.parse(path.join(rootDir, path.normalize(`/${named}`)));
    if (!assetTypes.includes(ext.slice(1).toLowerCase()))
        return null;
    const sizes = ['@3x', '@2x', ''].map((size) => path.join(dir, `${name}${size}${ext}`));
    return sizes.find(isFile) ?? null;
};
/** Where a font is, or null when none of the folders has it. */
export const fontFile = (folders, name) => folders.map((folder) => path.join(folder, name)).find(isFile) ?? null;
/** The file an address stands for, null when it is not there; undefined when it is no file's. */
const staticFile = (url, app) => {
    const { pathname } = url;
    if (pathname.startsWith('/assets/'))
        return assetFile(app, url);
    if (pathname.startsWith('/fonts/'))
        return fontFile(app.fontFolders, path.basename(decodeURIComponent(pathname)));
    const file = pathname === '/app.js' ? app.bundle : app.files[pathname];
    return file === undefined || isFile(file) ? file : null;
};
/** What is asked for, or null when the address cannot be read. */
const askedFor = (request, app) => {
    try {
        // Behind a host, so that `//graphql` stays the path it is.
        const url = new URL(`http://page${request.url}`);
        return { address: url.pathname, file: staticFile(url, app) };
    }
    catch {
        return null;
    }
};
const send = (response, { address, file }) => {
    if (typeof file !== 'string') {
        say(response, 404, `no ${address}`);
        return;
    }
    // The bundle is built again under the same name; the rest stays as it is.
    const kept = address === '/app.js' ? 'no-cache' : 'max-age=600';
    const type = TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream';
    response.writeHead(200, { 'content-type': type, 'cache-control': kept });
    pipeline(createReadStream(file), response, ended);
};
/** What the page sent, or null when it left in the middle. */
const bodyOf = async (request) => {
    const parts = [];
    try {
        for await (const part of request)
            parts.push(part);
    }
    catch {
        return null;
    }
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
        // An answer cut off in the middle cuts the page's off as well.
        pipeline(answer, response, ended);
    });
    // What a story breaks, the proxy drops or never answers, and the app is to see just that.
    onward.on('error', () => request.socket.destroy());
    response.on('close', () => onward.destroy());
    onward.end(body);
};
/** The app's subscriptions: a web socket, passed on as it is. */
const passSockets = (server, backend) => {
    server.on('upgrade', (request, socket, head) => {
        if (!isForHere(request)) {
            socket.destroy();
            return;
        }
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
const answered = async (app, body) => answerForAbsent(body, app.absent) ?? (await app.answer(body)) ?? null;
const passOn = async (app, passed, address) => {
    const body = await bodyOf(passed.request);
    if (body === null)
        return;
    const instead = address === '/graphql' ? await answered(app, body.toString()) : null;
    toBackend(app.backend, { ...passed, body, instead });
};
const respond = async (app, request, response) => {
    if (!isForHere(request))
        return say(response, 403, 'only for a page on this computer');
    const asked = askedFor(request, app);
    if (asked === null)
        return say(response, 400, 'not an address');
    if (asked.address === '/') {
        response.writeHead(200, { 'content-type': 'text/html' }).end(app.html);
        return undefined;
    }
    if (asked.file !== undefined)
        return send(response, asked);
    return passOn(app, { request, response }, asked.address);
};
export const webServer = (app) => {
    const server = createServer((request, response) => {
        // One request that fails is that request's failure, never the end of the server.
        respond(app, request, response).catch((error) => say(response, 500, `the web build's server failed: ${error}`));
    });
    passSockets(server, app.backend);
    return server;
};
