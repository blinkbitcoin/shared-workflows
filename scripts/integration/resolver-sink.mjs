#!/usr/bin/env node
// The resolver sink of an integration run (scripts/integration/run.sh): the
// answer to every host name no fake stands in for.
//
//   resolver-sink.mjs --log FILE [--address ADDRESS] [--dns-port N] [--http-port N] [--https-port N]
//
// The run's network has no route out, and every fake joins it under the names
// it stands in for. Docker's resolver answers those names itself and forwards
// every other lookup to the containers' --dns server, which is this program:
// it answers every A question with its own ADDRESS (by default the container's
// first IPv4 address) and every other question with no records, so a client
// falls back to IPv4. A job that reaches for a host nobody serves therefore
// connects here, on 443 or 80, instead of hanging until its timeout or failing
// with an error that names no host. Each connection is read until it names its
// host - the server name of a TLS ClientHello, the Host header of an HTTP
// request - and closed at once, unanswered.
//
// Every lookup and every connection is one JSON line appended to FILE, in the
// shape every fake logs (`{service, host, method, path, status}`):
//
//   {"service":"sink","host":"example.com","method":"DNS","path":"A","status":0}
//   {"service":"sink","host":"example.com","method":"TLS","path":"","status":0}
//   {"service":"sink","host":"example.com","method":"GET","path":"/x","status":0}
//
// status 0 means closed without an answer. A connection that names no host
// within PATIENCE_MS, or closes first, and a lookup or request whose name is
// empty, are logged with the host `(no name)`: no line has an empty host. Any
// sink line fails the scenario (run.sh), naming the host.
//
// Once every port is listening it prints `ready dns=N http=N https=N
// address=A` on stdout (run.sh waits for it), and it stops on SIGTERM or
// SIGINT, exiting 0. Exit 2 is a usage error, 1 a port it cannot listen on.
import dgram from 'node:dgram';
import { appendFileSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import { parseArgs } from 'node:util';

export const USAGE =
  'usage: resolver-sink.mjs --log FILE [--address ADDRESS] [--dns-port N] [--http-port N] [--https-port N]';

/** The host a connection is logged with when it never names one. */
export const NO_NAME = '(no name)';

/** How long a connection may take to name its host before it is closed. */
const PATIENCE_MS = 2000;

/** What a connection may send before it is closed for naming nothing. */
const MOST_BYTES = 16 * 1024;

const TYPES = { 1: 'A', 28: 'AAAA', 65: 'HTTPS' };

/**
 * The log line of one lookup or connection. Every line the sink writes is
 * made here, so none carries an empty host: a lookup of the root name or an
 * empty Host header is logged under NO_NAME, and run.sh names it like any other.
 */
export function sinkEntry(host, method, path) {
  return { service: 'sink', host: host || NO_NAME, method, path, status: 0 };
}

/** A DNS record type's name, or TYPE<n> for one this sink does not name. */
export function recordType(type) {
  return TYPES[type] ?? `TYPE${type}`;
}

/** Reads big-endian integers and text from BUFFER, throwing past its end. */
function reader(buffer, offset = 0) {
  const take = (count) => {
    if (offset + count > buffer.length) throw new RangeError('past the end');
    const start = offset;
    offset += count;
    return start;
  };
  return {
    get offset() { return offset; },
    u8: () => buffer[take(1)],
    u16: () => buffer.readUInt16BE(take(2)),
    skip: (count) => { take(count); },
    text: (count) => buffer.toString('latin1', take(count), offset),
  };
}

/**
 * The first question of the DNS query MESSAGE: `{ name, type, end }`, the name
 * in lower case and `end` the offset just past the question; null for anything
 * this sink cannot read as one plain question.
 */
export function parseQuestion(message) {
  try {
    const read = reader(message);
    read.skip(4);
    if (read.u16() < 1) return null;
    read.skip(6);
    const labels = [];
    for (let length = read.u8(); length !== 0; length = read.u8()) {
      if (length > 63) return null;
      labels.push(read.text(length));
    }
    const type = read.u16();
    read.skip(2);
    return { name: labels.join('.').toLowerCase(), type, end: read.offset };
  } catch {
    return null;
  }
}

/**
 * The answer to MESSAGE's QUESTION: for an A question, one record pointing at
 * ADDRESS; for any other, no records. Authoritative, no error, the id, the
 * opcode and the recursion-desired bit kept, and no additional records.
 */
export function dnsAnswer(message, question, address) {
  const header = Buffer.alloc(12);
  message.copy(header, 0, 0, 2);
  header[2] = 0x80 | (message[2] & 0x78) | 0x04 | (message[2] & 0x01);
  header[3] = 0x80;
  header.writeUInt16BE(1, 4);
  const records = [];
  if (question.type === 1) {
    const record = Buffer.alloc(16);
    record.writeUInt16BE(0xc00c, 0);
    record.writeUInt16BE(1, 2);
    record.writeUInt16BE(1, 4);
    record.writeUInt32BE(60, 6);
    record.writeUInt16BE(4, 10);
    address.split('.').forEach((part, index) => { record[12 + index] = Number(part); });
    records.push(record);
  }
  header.writeUInt16BE(records.length, 6);
  return Buffer.concat([header, message.subarray(12, question.end), ...records]);
}

/** The server name a TLS ClientHello in CHUNK asks for, or null. */
export function tlsServerName(chunk) {
  try {
    const read = reader(chunk);
    if (read.u8() !== 0x16) return null;
    read.skip(4);
    if (read.u8() !== 0x01) return null;
    read.skip(3 + 2 + 32);
    read.skip(read.u8());
    read.skip(read.u16());
    read.skip(read.u8());
    const end = read.u16() + read.offset;
    while (read.offset < end) {
      const type = read.u16();
      const length = read.u16();
      if (type !== 0) {
        read.skip(length);
        continue;
      }
      read.skip(3);
      return read.text(read.u16()).toLowerCase();
    }
    return null;
  } catch {
    return null;
  }
}

/** `{ host, method, path }` of the HTTP request in CHUNK once its headers are complete, else null. */
export function httpRequest(chunk) {
  const text = chunk.toString('latin1');
  const end = text.indexOf('\r\n\r\n');
  if (end < 0) return null;
  const [requestLine, ...headers] = text.slice(0, end).split('\r\n');
  const [method, path] = requestLine.split(' ');
  const host = headers.find((header) => /^host:/i.test(header));
  return {
    host: (host ? host.slice(5).trim().replace(/:\d+$/, '').toLowerCase() : '') || NO_NAME,
    method,
    path,
  };
}

/** The first IPv4 address of INTERFACES that is not loopback, or null. */
export function defaultAddress(interfaces) {
  const found = Object.values(interfaces).flat().find((entry) => entry.family === 'IPv4' && !entry.internal);
  return found ? found.address : null;
}

/**
 * A connection handler that reads until PARSE names the request, logs it (or
 * the connection under NO_NAME when it closes, runs out of PATIENCE or says
 * too much without naming a host), and closes the connection.
 */
function catcher(kind, parse, log, patience) {
  return (socket) => {
    let received = Buffer.alloc(0);
    let done = false;
    const finish = (found) => {
      if (done) return;
      done = true;
      log(sinkEntry(found?.host, found?.method ?? kind, found?.path ?? ''));
      socket.destroy();
    };
    socket.setTimeout(patience, () => finish(null));
    socket.on('error', () => {});
    socket.on('close', () => finish(null));
    socket.on('data', (chunk) => {
      received = Buffer.concat([received, chunk]);
      const found = parse(received);
      if (found || received.length >= MOST_BYTES) finish(found);
    });
  };
}

/** The TLS reader in the shape the catcher wants. */
function tlsRequest(chunk) {
  const host = tlsServerName(chunk);
  return host ? { host, method: 'TLS', path: '' } : null;
}

/** Start LISTENER (a UDP socket or a TCP server) on PORT at BIND. */
function listen(listener, port, bind) {
  return new Promise((resolve, reject) => {
    listener.once('error', reject);
    const ready = () => {
      listener.off('error', reject);
      resolve(listener.address().port);
    };
    if (listener instanceof dgram.Socket) listener.bind(port, bind, ready);
    else listener.listen(port, bind, ready);
  });
}

/** Close LISTENER; a server that never listened still calls back, with an error this ignores. */
function closeQuietly(listener) {
  return new Promise((resolve) => {
    listener.close(() => resolve());
  });
}

/**
 * Start the sink: DNS on UDP, and the HTTP and TLS catchers on TCP, on PORTS
 * (`{ dns, http, https }`, 0 for any free one) at BIND.
 * Resolves to `{ ports, close }` once all three listen; rejects with the
 * listen error, after closing what had started.
 */
export async function startSink({ address, log, ports, bind = '0.0.0.0', patience = PATIENCE_MS }) {
  const udp = dgram.createSocket('udp4');
  udp.on('message', (message, peer) => {
    const question = parseQuestion(message);
    if (!question) return;
    log(sinkEntry(question.name, 'DNS', recordType(question.type)));
    udp.send(dnsAnswer(message, question, address), peer.port, peer.address);
  });
  const http = net.createServer(catcher('HTTP', httpRequest, log, patience));
  const https = net.createServer(catcher('TLS', tlsRequest, log, patience));
  const all = [udp, http, https];
  const close = () => Promise.all(all.map(closeQuietly)).then(() => undefined);
  try {
    const dns = await listen(udp, ports.dns, bind);
    const httpPort = await listen(http, ports.http, bind);
    const httpsPort = await listen(https, ports.https, bind);
    return { ports: { dns, http: httpPort, https: httpsPort }, close };
  } catch (error) {
    await close();
    throw error;
  }
}

/**
 * A promise that resolves on the first SIGTERM or SIGINT SIGNALS emits. Made
 * before the ready line goes out: a stop sent the moment a caller reads it
 * would otherwise find no listener, and the default action kills the process.
 */
function whenSignalled(signals) {
  return new Promise((resolve) => {
    signals.once('SIGTERM', resolve);
    signals.once('SIGINT', resolve);
  });
}

/** A port number from the command line, or null for one that is not. */
function port(value, fallback) {
  if (value === undefined) return fallback;
  const number = /^\d+$/.test(value) ? Number(value) : -1;
  return number >= 0 && number <= 65535 ? number : null;
}

/**
 * The whole program, resolving to its exit code once it stops. Its streams,
 * the network interfaces, the log writer and the stop signal arrive through
 * the second argument, so the tests reach every path in-process.
 */
export async function main(
  argv,
  {
    stdout = process.stdout,
    stderr = process.stderr,
    append = appendFileSync,
    interfaces = os.networkInterfaces,
    stopped,
    signals = process,
  } = {},
) {
  let values;
  try {
    ({ values } = parseArgs({
      args: argv,
      options: {
        log: { type: 'string' },
        address: { type: 'string' },
        'dns-port': { type: 'string' },
        'http-port': { type: 'string' },
        'https-port': { type: 'string' },
      },
    }));
  } catch (error) {
    stderr.write(`${error.message}\n${USAGE}\n`);
    return 2;
  }
  const ports = { dns: port(values['dns-port'], 53), http: port(values['http-port'], 80), https: port(values['https-port'], 443) };
  if (!values.log || Object.values(ports).includes(null)) {
    stderr.write(`${USAGE}\n`);
    return 2;
  }
  const address = values.address ?? defaultAddress(interfaces());
  if (!address) {
    stderr.write('resolver-sink: no IPv4 address to answer with - pass --address\n');
    return 2;
  }
  const file = values.log;
  let running;
  try {
    running = await startSink({ address, ports, log: (entry) => append(file, `${JSON.stringify(entry)}\n`) });
  } catch (error) {
    stderr.write(`resolver-sink: could not listen: ${error.message}\n`);
    return 1;
  }
  const stop = stopped ?? whenSignalled(signals);
  stdout.write(`ready dns=${running.ports.dns} http=${running.ports.http} https=${running.ports.https} address=${address}\n`);
  await stop;
  await running.close();
  return 0;
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2));
