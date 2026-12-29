/*
 * Node's own way to the network: shut for the app, which has none on a phone, and open to the
 * test's own setup and to this package, which load before the app does.
 */
import dns from 'node:dns';
import http from 'node:http';
import type net from 'node:net';
import { promisify } from 'node:util';
import { shutNodeNetwork } from '../../../src/jest/phone/node-network';
import { phone } from '../../../src/jest/phone/phone';
import { outOfTheBox } from '../../../src/jest/phone/testing';

beforeEach(outOfTheBox);
afterEach(() => {
  for (const name of NAMES) jest.dontMock(name);
  jest.resetModules();
});

const NAMES = ['http', 'https', 'http2', 'net', 'tls', 'dgram', 'dns', 'dns/promises'];
/** What the app gets for a module's name once it has started. */
const inTheApp = (name: string) => {
  shutNodeNetwork();
  jest.resetModules();
  return jest.requireMock(name);
};

it.each([
  ['http', 'request'],
  ['http', 'get'],
  ['http', 'createServer'],
  ['https', 'request'],
  ['https', 'get'],
  ['http2', 'connect'],
  ['net', 'connect'],
  ['net', 'createConnection'],
  ['tls', 'connect'],
  ['dgram', 'createSocket'],
  ['dns', 'lookup'],
  ['dns/promises', 'lookup'],
])('%s.%s fails by name in the app, and the story with it', (name, member) => {
  const library = inTheApp(name);
  expect(() => library[member]('https://tracker.example')).toThrow(
    `virtual phone: node:${name}.${member} is not on a phone`,
  );
  expect(phone().refused).toEqual([`node:${name}.${member}`]);
  // By the name with the prefix it is the same module.
  expect(jest.requireMock(`node:${name}`)).toBe(library);
});

it.each([
  ['http', 'ClientRequest'],
  ['net', 'Socket'],
  ['tls', 'TLSSocket'],
  ['dgram', 'Socket'],
  ['dns', 'Resolver'],
])('no %s.%s is made in the app, which may still name it', (name, member) => {
  const library = inTheApp(name);
  class Own extends library[member] {}
  expect({} instanceof library[member]).toBe(false);
  for (const make of [() => new library[member](), () => new Own()])
    expect(make).toThrow(`node:${name}.${member} is not on a phone`);
});

it('a library that only loads one, or reads from it, goes on', async () => {
  const library = inTheApp('http');
  expect(library.STATUS_CODES[404]).toBe('Not Found');
  expect(new library.Agent()).toBeInstanceOf(http.Agent);
  // Made anew by a library as it loads, and shut all the same.
  const lookup = promisify(inTheApp('dns').lookup);
  await expect(lookup('tracker.example')).rejects.toThrow('node:dns.lookup is not on a phone');
  expect(() => inTheApp('dns').promises.lookup('tracker.example')).toThrow('is not on a phone');
});

it('the test’s own code keeps what it loaded before the app started', async () => {
  shutNodeNetwork();
  jest.resetModules();
  const server = http.createServer((_request, response) => void response.end('open'));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as net.AddressInfo;
  const status = await new Promise((resolve) => {
    http.get(`http://127.0.0.1:${port}/`, (response) => resolve(response.resume().statusCode));
  });
  expect(status).toBe(200);
  await new Promise((resolve) => server.close(resolve));
  expect((await promisify(dns.lookup)('127.0.0.1')).address).toBe('127.0.0.1');
  // And says so itself where it needs one later.
  expect(jest.requireActual('http').request).toBe(http.request);
});
