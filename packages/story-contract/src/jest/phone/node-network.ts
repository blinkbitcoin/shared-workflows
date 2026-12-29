// Node's own way to the network, which no phone has. The app runs in Node here, so a library
// that brings a Node build of itself would reach any host with it, round the phone's sealed
// network (system.ts).
import { phone } from './phone';

/** What opens a connection, a port or a socket, or asks a name server, in each module. */
const OPENS: Record<string, readonly string[]> = {
  http: ['request', 'get', 'createServer', 'ClientRequest', 'Server'],
  https: ['request', 'get', 'createServer', 'Server'],
  http2: ['connect', 'createServer', 'createSecureServer'],
  net: ['connect', 'createConnection', 'createServer', 'Socket', 'Stream', 'Server'],
  tls: ['connect', 'createServer', 'TLSSocket', 'Server'],
  dgram: ['createSocket', 'Socket'],
};
/** Every call of these asks a name server, or says which one to ask. */
const NAME_SERVERS = ['dns', 'dns/promises'];

type Call = (...args: unknown[]) => unknown;

const shut = (called: string, real: Call): Call => {
  const refuse = (): never => {
    // The app may well catch this and go on, so the story hears of it as of a refused host.
    phone().refused.push(called);
    throw new Error(
      `virtual phone: ${called} is not on a phone: the app has fetch and WebSocket. A stand-in ` +
        'of the test that needs it loads its library in the setup file, before the app starts, ' +
        'or takes the module with jest.requireActual',
    );
  };
  // A class stays one, to be named, extended or asked whether something is of it.
  return /\.[A-Z]/.test(called)
    ? new Proxy(real, { apply: refuse, construct: refuse })
    : () => refuse();
};

const shutModule = (name: string): Record<string, unknown> => {
  const real: Record<string, unknown> = jest.requireActual(name);
  const opens = NAME_SERVERS.includes(name)
    ? Object.keys(real).filter((member) => typeof real[member] === 'function')
    : (OPENS[name] as readonly string[]);
  return {
    ...real,
    ...(name === 'dns' ? { promises: shutModule('dns/promises') } : {}),
    ...Object.fromEntries(
      opens.map((member) => [member, shut(`node:${name}.${member}`, real[member] as Call)]),
    ),
  };
};

/**
 * From here on a module that asks for one of Node's network modules gets it with nothing in it
 * that connects: reading from it works, for a library that only loads it. Called as the app
 * starts, whose modules are all loaded anew: what was loaded before (Jest, the test and its
 * setup files, this package) keeps the real ones.
 */
export const shutNodeNetwork = (): void => {
  for (const name of [...Object.keys(OPENS), ...NAME_SERVERS])
    jest.doMock(name, () => shutModule(name));
};
