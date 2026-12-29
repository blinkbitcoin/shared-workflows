import { createServer, request, } from 'node:http';
import { connect } from 'node:net';
import { pipeline } from 'node:stream';
import { setTimeout as sleep } from 'node:timers/promises';
import { cutsConnections, operationOf, QUIET_LIMIT_MS, QUIET_MS, ruleOn, } from '../domain/network-rules.mjs';
const moved = (state, by) => {
    state.onTheirWay += by;
    state.changed = Date.now();
};
const drop = (sockets) => {
    for (const socket of sockets)
        socket.destroy();
};
const reply = (answer, status, body) => {
    answer.writeHead(status, { 'content-type': 'application/json' });
    answer.end(JSON.stringify(body));
};
const passOn = (state, { host, port }, { asked, answer, body }) => {
    const { method, url, headers } = asked;
    const sent = request({ host, port, method, path: url, headers }, (got) => {
        answer.writeHead(got.statusCode, got.headers);
        // One that dies on either side ends the other: a phone sees the answer break off.
        pipeline(got, answer, () => { });
    });
    // No backend there: the app gets what it would without the proxy, a dropped connection.
    sent.on('error', () => asked.socket.destroy());
    // The app gave up before it had all of the answer: nobody is there for the rest.
    answer.once('close', () => {
        if (!answer.writableFinished)
            sent.destroy();
    });
    sent.once('socket', (socket) => socket.unref());
    moved(state, 1);
    sent.once('close', () => moved(state, -1));
    sent.end(body);
};
const hold = ({ held }, socket) => {
    held.add(socket);
    socket.once('close', () => held.delete(socket));
};
/** Does to a request what the rules of the moment say, once all of it is here. */
const serve = (state, upstream, { asked, answer }) => {
    const chunks = [];
    asked.on('data', (chunk) => chunks.push(chunk));
    asked.on('end', () => {
        const body = Buffer.concat(chunks);
        const rule = ruleOn(state.rules, operationOf(body.toString()));
        if (rule === null)
            passOn(state, upstream, { asked, answer, body });
        else if (rule.effect === 'answer')
            reply(answer, 200, rule.answer);
        else if (rule.effect === 'hold')
            hold(state, asked.socket);
        else
            asked.socket.destroy();
    });
};
/** An upgraded connection (the live updates' WebSocket) is carried as bytes, both ways. */
const carry = ({ live }, upstream, { asked, socket, head }) => {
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
    for (const side of [socket, backend])
        side.on('close', end).on('error', end);
};
const listening = (server, port) => new Promise((resolve, reject) => {
    server.once('error', reject);
    server.on('connection', (socket) => socket.unref());
    server.listen(port, '127.0.0.1', () => resolve(server.address().port));
    server.unref();
});
const atRest = () => ({
    rules: [],
    held: new Set(),
    live: new Set(),
    onTheirWay: 0,
    changed: Date.now(),
});
export const startProxy = (port, upstream, plays = () => null) => {
    const state = atRest();
    const busy = (forMs) => state.onTheirWay > 0 || Date.now() - state.changed < forMs;
    const server = createServer((asked, answer) => {
        const played = plays(asked.url.split('?')[0]);
        if (played)
            reply(answer, played.status, played.body);
        else
            serve(state, upstream, { asked, answer });
    });
    server.on('upgrade', (asked, socket, head) => {
        if (cutsConnections(state.rules))
            socket.destroy();
        else
            carry(state, upstream, { asked, socket, head });
    });
    return {
        ready: listening(server, port),
        rules: (next) => {
            state.rules = next;
            drop(state.held);
            if (cutsConnections(next))
                drop(state.live);
        },
        quiet: async (forMs = QUIET_MS, withinMs = QUIET_LIMIT_MS) => {
            const until = Date.now() + withinMs;
            while (busy(forMs) && Date.now() < until)
                await sleep(20);
        },
        close: async () => {
            drop(state.held);
            drop(state.live);
            server.closeAllConnections();
            await new Promise((resolve) => server.close(resolve));
        },
    };
};
