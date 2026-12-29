// Node's own way to the network, which no phone has. The app runs in Node here, so a library
// that brings a Node build of itself would reach any host with it, round the phone's sealed
// network (system.ts).
import { phone } from './phone';
/** What opens a connection, a port or a socket, or asks a name server, in each module. */
const OPENS = {
    http: ['request', 'get', 'createServer', 'ClientRequest', 'Server'],
    https: ['request', 'get', 'createServer', 'Server'],
    http2: ['connect', 'createServer', 'createSecureServer'],
    net: ['connect', 'createConnection', 'createServer', 'Socket', 'Stream', 'Server'],
    tls: ['connect', 'createServer', 'TLSSocket', 'Server'],
    dgram: ['createSocket', 'Socket'],
};
/** Every call of these asks a name server, or says which one to ask. */
const NAME_SERVERS = ['dns', 'dns/promises'];
const shut = (called, real) => {
    const refuse = () => {
        // The app may well catch this and go on, so the story hears of it as of a refused host.
        phone().refused.push(called);
        throw new Error(`virtual phone: ${called} is not on a phone: the app has fetch and WebSocket. A stand-in ` +
            'of the test that needs it loads its library in the setup file, before the app starts, ' +
            'or takes the module with jest.requireActual');
    };
    // A class stays one, to be named, extended or asked whether something is of it.
    return /\.[A-Z]/.test(called)
        ? new Proxy(real, { apply: refuse, construct: refuse })
        : () => refuse();
};
const shutModule = (name) => {
    const real = jest.requireActual(name);
    const opens = NAME_SERVERS.includes(name)
        ? Object.keys(real).filter((member) => typeof real[member] === 'function')
        : OPENS[name];
    return {
        ...real,
        ...(name === 'dns' ? { promises: shutModule('dns/promises') } : {}),
        ...Object.fromEntries(opens.map((member) => [member, shut(`node:${name}.${member}`, real[member])])),
    };
};
/**
 * From here on a module that asks for one of Node's network modules gets it with nothing in it
 * that connects: reading from it works, for a library that only loads it. Called as the app
 * starts, whose modules are all loaded anew: what was loaded before (Jest, the test and its
 * setup files, this package) keeps the real ones.
 */
export const shutNodeNetwork = () => {
    for (const name of [...Object.keys(OPENS), ...NAME_SERVERS])
        jest.doMock(name, () => shutModule(name));
};
