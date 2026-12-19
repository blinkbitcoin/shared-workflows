import { createServer } from 'node:http';
import { StoryContractError } from '../domain/errors.mjs';
const HOST = '127.0.0.1';
const readBody = async (request) => {
    const chunks = [];
    for await (const chunk of request)
        chunks.push(chunk);
    try {
        return JSON.parse(Buffer.concat(chunks).toString('utf8'));
    }
    catch {
        return null;
    }
};
const send = (response, status, body) => {
    response.writeHead(status, { 'content-type': 'application/json' });
    response.end(JSON.stringify(body));
};
/** A refused request is the caller's mistake (400); anything else the fixture's (500). */
const statusOf = (error) => error instanceof StoryContractError && error.code === 'fixture' ? 400 : 500;
const endpointOf = (routes, request) => {
    const route = String(request.url);
    return request.method === 'POST' && Object.hasOwn(routes, route)
        ? { route, endpoint: routes[route] }
        : null;
};
const handle = (routes, logger) => async (request, response) => {
    const found = endpointOf(routes, request);
    if (found === null) {
        send(response, 404, { error: `only POST ${Object.keys(routes).join(', ')}` });
        return;
    }
    try {
        send(response, 200, await found.endpoint(await readBody(request)));
    }
    catch (error) {
        const message = error.message;
        logger.error(`${found.route.slice(1)} failed: ${message}`);
        send(response, statusOf(error), { error: message });
    }
};
const closing = (server) => () => new Promise((resolve) => {
    server.close(() => resolve());
});
/** Starts the service on the port (0 picks a free one). */
export const startFixtureServer = (routes, logger, port) => {
    const server = createServer(handle(routes, logger));
    return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, HOST, () => {
            const { port: bound } = server.address();
            resolve({ url: `http://${HOST}:${bound}`, close: closing(server) });
        });
    });
};
