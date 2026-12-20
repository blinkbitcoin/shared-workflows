// scripts/integration/resolver-sink.mjs: the resolver sink of an integration
// run, which answers every name nobody aliases with its own address, logs every
// lookup and every connection it then receives, and closes each at once.
//
// Covered here: the DNS question parser (a good query, and each malformed one:
// short, no question, a compressed or oversized label, cut short), the answer
// (an A record for A, no records for any other type), the record type names,
// the TLS server name reader (a real ClientHello, one without the extension,
// not a handshake, not a ClientHello, cut short), the HTTP request reader, the
// default address; the sink over real sockets (a lookup answered and logged, an
// AAAA lookup answered empty, a malformed packet ignored, a TLS connection
// logged by its server name, an HTTP request by its Host, a connection that
// names nothing logged when it closes and when the patience runs out, a port
// already taken closing what was opened); and every way out of main (usage
// errors, no address, a port it cannot bind, a clean stop), plus the program
// run as a program and stopped with SIGTERM.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import dgram from 'node:dgram';
import { Resolver } from 'node:dns/promises';
import { EventEmitter } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import tls from 'node:tls';
import { fileURLToPath } from 'node:url';
import {
  NO_NAME,
  USAGE,
  defaultAddress,
  dnsAnswer,
  httpRequest,
  main,
  parseQuestion,
  recordType,
  startSink,
  tlsServerName,
} from '../scripts/integration/resolver-sink.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = path.join(ROOT, 'scripts/integration/resolver-sink.mjs');

const scratch = mkdtempSync(path.join(tmpdir(), 'resolver-sink-'));
after(() => rmSync(scratch, { recursive: true, force: true }));

/** A writable stream stand-in that keeps what was written. */
function sink() {
  return { text: '', write(chunk) { this.text += chunk; } };
}

/** A DNS query for NAME of TYPE, as a resolver sends it. */
function query(name, type = 1, id = 0x1234) {
  const header = Buffer.from([id >> 8, id & 0xff, 0x01, 0x00, 0, 1, 0, 0, 0, 0, 0, 0]);
  const labels = name.split('.').map((label) => Buffer.concat([Buffer.from([label.length]), Buffer.from(label)]));
  return Buffer.concat([header, ...labels, Buffer.from([0, type >> 8, type & 0xff, 0, 1])]);
}

/** A ClientHello as node's TLS client sends it for SERVERNAME (none when undefined). */
async function clientHello(servername) {
  const server = net.createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const got = new Promise((resolve) => {
    server.once('connection', (socket) => {
      socket.once('data', (chunk) => {
        socket.destroy();
        resolve(chunk);
      });
    });
  });
  const client = tls.connect({ host: '127.0.0.1', port: server.address().port, servername, rejectUnauthorized: false });
  client.on('error', () => {});
  const chunk = await got;
  client.destroy();
  server.close();
  return chunk;
}

/** The JSON lines in FILE, parsed. */
function lines(file) {
  let text = '';
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    return [];
  }
  return text.split('\n').filter(Boolean).map((line) => JSON.parse(line));
}

/** Poll until CHECK returns true, for at most 10 s. */
async function until(check, what) {
  const deadline = Date.now() + 10_000;
  while (!check()) {
    if (Date.now() > deadline) assert.fail(`gave up waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

/** A sink on loopback with free ports, logging into an array. */
async function loopbackSink(options = {}) {
  const entries = [];
  const running = await startSink({
    address: '10.9.8.7',
    bind: '127.0.0.1',
    ports: { dns: 0, http: 0, https: 0 },
    log: (entry) => entries.push(entry),
    ...options,
  });
  return { ...running, entries };
}

test('parseQuestion reads the id, the name in lower case and the type', () => {
  const question = parseQuestion(query('Example.COM', 28));
  assert.deepEqual(question, { name: 'example.com', type: 28, end: 12 + 13 + 4 });
});

test('parseQuestion refuses a message that is not one question it can read', () => {
  assert.equal(parseQuestion(Buffer.alloc(5)), null, 'shorter than a header');
  const none = query('a.b');
  none[5] = 0;
  assert.equal(parseQuestion(none), null, 'no question');
  const compressed = query('a.b');
  compressed[12] = 0xc0;
  assert.equal(parseQuestion(compressed), null, 'a compressed label');
  assert.equal(parseQuestion(query('a.b').subarray(0, 16)), null, 'cut short');
});

test('dnsAnswer answers an A question with ADDRESS, as an authority, keeping the id and the question', () => {
  const message = query('github.com', 1, 0xbeef);
  const answer = dnsAnswer(message, parseQuestion(message), '10.9.8.7');
  assert.equal(answer.readUInt16BE(0), 0xbeef);
  assert.equal(answer[2] & 0x80, 0x80, 'a response');
  assert.equal(answer[2] & 0x04, 0x04, 'authoritative');
  assert.equal(answer[2] & 0x01, 0x01, 'recursion desired, copied');
  assert.equal(answer[3], 0x80, 'recursion available, no error');
  assert.equal(answer.readUInt16BE(6), 1, 'one answer');
  assert.deepEqual([...answer.subarray(answer.length - 4)], [10, 9, 8, 7]);
});

test('dnsAnswer answers any other type with no records, so the client falls back to IPv4', () => {
  const message = query('github.com', 28);
  const answer = dnsAnswer(message, parseQuestion(message), '10.9.8.7');
  assert.equal(answer.readUInt16BE(6), 0);
  assert.equal(answer.length, message.length);
});

test('recordType names the common types and numbers the rest', () => {
  assert.equal(recordType(1), 'A');
  assert.equal(recordType(28), 'AAAA');
  assert.equal(recordType(65), 'HTTPS');
  assert.equal(recordType(99), 'TYPE99');
});

test('tlsServerName reads the server name from a ClientHello', async () => {
  assert.equal(tlsServerName(await clientHello('registry.npmjs.org')), 'registry.npmjs.org');
});

test('tlsServerName is null for a ClientHello without one, and for anything else', async () => {
  const hello = await clientHello(undefined);
  assert.equal(tlsServerName(hello), null, 'no server name');
  assert.equal(tlsServerName(Buffer.from('GET / HTTP/1.1\r\n')), null, 'not a handshake');
  const notHello = Buffer.from(hello);
  notHello[5] = 0x02;
  assert.equal(tlsServerName(notHello), null, 'not a ClientHello');
  const named = await clientHello('a.example.org');
  assert.equal(tlsServerName(named.subarray(0, 60)), null, 'cut short');
});

test('httpRequest reads the method, the path and the Host once the headers are complete', () => {
  assert.deepEqual(httpRequest(Buffer.from('GET /x?y=1 HTTP/1.1\r\nAccept: */*\r\nHOST: Example.com:80\r\n\r\n')), {
    host: 'example.com',
    method: 'GET',
    path: '/x?y=1',
  });
  assert.equal(httpRequest(Buffer.from('GET / HTTP/1.1\r\nHost: a\r\n')), null, 'headers not complete');
  assert.deepEqual(httpRequest(Buffer.from('GET / HTTP/1.0\r\n\r\n')), { host: NO_NAME, method: 'GET', path: '/' }, 'no Host');
  assert.deepEqual(httpRequest(Buffer.from('GET / HTTP/1.1\r\nHost: \r\n\r\n')), { host: NO_NAME, method: 'GET', path: '/' }, 'an empty Host');
  assert.deepEqual(httpRequest(Buffer.from('GET / HTTP/1.1\r\nHost: :80\r\n\r\n')), { host: NO_NAME, method: 'GET', path: '/' }, 'a Host with only a port');
});

test('defaultAddress is the first IPv4 address that is not loopback, or null', () => {
  assert.equal(
    defaultAddress({
      lo: [{ family: 'IPv4', internal: true, address: '127.0.0.1' }],
      eth0: [
        { family: 'IPv6', internal: false, address: 'fe80::1' },
        { family: 'IPv4', internal: false, address: '172.18.0.2' },
      ],
    }),
    '172.18.0.2',
  );
  assert.equal(defaultAddress({ lo: [{ family: 'IPv4', internal: true, address: '127.0.0.1' }] }), null);
});

test('a lookup is answered with the sink address and logged; AAAA gets no records; a malformed packet nothing', async () => {
  const running = await loopbackSink();
  try {
    const resolver = new Resolver({ timeout: 2000, tries: 1 });
    resolver.setServers([`127.0.0.1:${running.ports.dns}`]);
    assert.deepEqual(await resolver.resolve4('leak.example.org'), ['10.9.8.7']);
    await assert.rejects(resolver.resolve6('leak.example.org'), { code: 'ENODATA' });
    const socket = dgram.createSocket('udp4');
    await new Promise((resolve) => socket.send(Buffer.alloc(3), running.ports.dns, '127.0.0.1', resolve));
    socket.close();
    assert.deepEqual(await resolver.resolve4('second.example.org'), ['10.9.8.7']);
    assert.deepEqual(running.entries, [
      { service: 'sink', host: 'leak.example.org', method: 'DNS', path: 'A', status: 0 },
      { service: 'sink', host: 'leak.example.org', method: 'DNS', path: 'AAAA', status: 0 },
      { service: 'sink', host: 'second.example.org', method: 'DNS', path: 'A', status: 0 },
    ]);
  } finally {
    await running.close();
  }
});

test('a lookup of the root name is answered and logged with no name, never an empty host', async () => {
  const running = await loopbackSink();
  try {
    const root = Buffer.from([0x43, 0x21, 0x01, 0x00, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 1]);
    const socket = dgram.createSocket('udp4');
    const reply = await new Promise((resolve) => {
      socket.on('message', resolve);
      socket.send(root, running.ports.dns, '127.0.0.1');
    });
    socket.close();
    assert.equal(reply.readUInt16BE(0), 0x4321);
    assert.deepEqual(running.entries, [{ service: 'sink', host: NO_NAME, method: 'DNS', path: 'A', status: 0 }]);
  } finally {
    await running.close();
  }
});

test('an HTTP request with an empty Host is logged with no name, never an empty host', async () => {
  const running = await loopbackSink();
  try {
    await new Promise((resolve) => {
      const socket = net.connect(running.ports.http, '127.0.0.1', () => socket.write('GET / HTTP/1.1\r\nHost:\r\n\r\n'));
      socket.on('error', () => {});
      socket.on('close', resolve);
    });
    await until(() => running.entries.length === 1, 'the entry');
    assert.deepEqual(running.entries, [{ service: 'sink', host: NO_NAME, method: 'GET', path: '/', status: 0 }]);
  } finally {
    await running.close();
  }
});

test('a TLS connection is logged by its server name and closed at once', async () => {
  const running = await loopbackSink();
  try {
    const failure = await new Promise((resolve) => {
      const client = tls.connect({ host: '127.0.0.1', port: running.ports.https, servername: 'api.anthropic.com' });
      client.on('error', resolve);
      client.on('close', () => resolve(new Error('closed')));
    });
    assert.ok(failure instanceof Error);
    await until(() => running.entries.length === 1, 'the TLS entry');
    assert.deepEqual(running.entries, [{ service: 'sink', host: 'api.anthropic.com', method: 'TLS', path: '', status: 0 }]);
  } finally {
    await running.close();
  }
});

test('an HTTP request is logged by its Host, method and path, and closed unanswered', async () => {
  const running = await loopbackSink();
  try {
    const reply = await new Promise((resolve) => {
      const socket = net.connect(running.ports.http, '127.0.0.1', () => {
        socket.write('POST /upload HTTP/1.1\r\nHost: uploads.example.org\r\n\r\n');
      });
      let text = '';
      socket.on('data', (chunk) => { text += chunk; });
      socket.on('error', () => {});
      socket.on('close', () => resolve(text));
    });
    assert.equal(reply, '');
    assert.deepEqual(running.entries, [{ service: 'sink', host: 'uploads.example.org', method: 'POST', path: '/upload', status: 0 }]);
  } finally {
    await running.close();
  }
});

test('a connection that names nothing is logged when it closes, is reset, or runs out of patience', async () => {
  const running = await loopbackSink({ patience: 200 });
  try {
    await new Promise((resolve) => {
      const socket = net.connect(running.ports.http, '127.0.0.1', () => socket.end('GET / HTTP/1.1\r\n'));
      socket.on('close', resolve);
    });
    await until(() => running.entries.length === 1, 'the entry of a closed connection');
    await new Promise((resolve) => {
      // To an address, node's client sends a ClientHello without a server name.
      const client = tls.connect({ host: '127.0.0.1', port: running.ports.https, rejectUnauthorized: false });
      client.on('error', () => {});
      client.on('close', resolve);
    });
    await until(() => running.entries.length === 2, 'the entry of a ClientHello without a name');
    await new Promise((resolve) => {
      const socket = net.connect(running.ports.http, '127.0.0.1', () => {
        socket.write('GET / HTTP/1.1\r\n', () => socket.resetAndDestroy());
      });
      socket.on('error', () => {});
      socket.on('close', resolve);
    });
    await until(() => running.entries.length === 3, 'the entry of a connection reset by its peer');
    assert.deepEqual(running.entries, [
      { service: 'sink', host: NO_NAME, method: 'HTTP', path: '', status: 0 },
      { service: 'sink', host: NO_NAME, method: 'TLS', path: '', status: 0 },
      { service: 'sink', host: NO_NAME, method: 'HTTP', path: '', status: 0 },
    ]);
  } finally {
    await running.close();
  }
});

test('a connection that keeps talking without naming a host is closed once it has said enough', async () => {
  const running = await loopbackSink();
  try {
    await new Promise((resolve) => {
      const socket = net.connect(running.ports.http, '127.0.0.1', () => socket.write(Buffer.alloc(20_000, 0x41)));
      socket.on('error', () => {});
      socket.on('close', resolve);
    });
    await until(() => running.entries.length === 1, 'the entry');
    assert.equal(running.entries[0].host, NO_NAME);
  } finally {
    await running.close();
  }
});

test('a port that is taken fails the start, and what was opened is closed', async () => {
  const taken = net.createServer();
  await new Promise((resolve) => taken.listen(0, '127.0.0.1', resolve));
  const udp = dgram.createSocket('udp4');
  await new Promise((resolve) => udp.bind(0, '127.0.0.1', resolve));
  try {
    await assert.rejects(
      startSink({ address: '10.9.8.7', bind: '127.0.0.1', ports: { dns: 0, http: 0, https: taken.address().port }, log: () => {} }),
      { code: 'EADDRINUSE' },
      'the last TCP port',
    );
    await assert.rejects(
      startSink({ address: '10.9.8.7', bind: '127.0.0.1', ports: { dns: udp.address().port, http: 0, https: 0 }, log: () => {} }),
      { code: 'EADDRINUSE' },
      'the DNS port',
    );
  } finally {
    taken.close();
    udp.close();
  }
});

test('main refuses an unknown flag, a missing --log and a port that is not one, with exit 2', async () => {
  for (const argv of [['--log', 'x', '--fast'], [], ['--log', 'x', '--dns-port', 'many'], ['--log', 'x', '--https-port', '70000'], ['--log', 'x', 'extra']]) {
    const stderr = sink();
    assert.equal(await main(argv, { stderr, stdout: sink() }), 2, argv.join(' '));
    assert.match(stderr.text, /usage: resolver-sink\.mjs/);
  }
  assert.match(USAGE, /--log FILE/);
});

test('main without --address and with no IPv4 address to answer with exits 2', async () => {
  const stderr = sink();
  assert.equal(await main(['--log', 'x'], { stderr, stdout: sink(), interfaces: () => ({}) }), 2);
  assert.match(stderr.text, /--address/);
});

test('main exits 1 naming the port when it cannot listen', async () => {
  const taken = net.createServer();
  await new Promise((resolve) => taken.listen(0, '0.0.0.0', resolve));
  try {
    const stderr = sink();
    const status = await main(
      ['--log', path.join(scratch, 'taken.jsonl'), '--address', '10.0.0.1', '--dns-port', '0', '--http-port', String(taken.address().port), '--https-port', '0'],
      { stderr, stdout: sink() },
    );
    assert.equal(status, 1);
    assert.match(stderr.text, /could not listen/);
  } finally {
    taken.close();
  }
});

test('main says ready with its ports, logs to the file, and stops cleanly when told to', async () => {
  const file = path.join(scratch, 'main.jsonl');
  const stdout = sink();
  let stop;
  const stopped = new Promise((resolve) => { stop = resolve; });
  const done = main(['--log', file, '--dns-port', '0', '--http-port', '0', '--https-port', '0'], {
    stdout,
    stderr: sink(),
    stopped,
    interfaces: () => ({ eth0: [{ family: 'IPv4', internal: false, address: '127.0.0.1' }] }),
  });
  await until(() => stdout.text.startsWith('ready'), 'ready');
  const port = Number(/dns=(\d+)/.exec(stdout.text)[1]);
  const resolver = new Resolver({ timeout: 2000, tries: 1 });
  resolver.setServers([`127.0.0.1:${port}`]);
  assert.deepEqual(await resolver.resolve4('main.example.org'), ['127.0.0.1']);
  stop();
  assert.equal(await done, 0);
  assert.deepEqual(lines(file), [{ service: 'sink', host: 'main.example.org', method: 'DNS', path: 'A', status: 0 }]);
});

test('run as a program, it says ready, answers, and exits 0 on SIGTERM', async () => {
  const file = path.join(scratch, 'program.jsonl');
  const child = spawn(process.execPath, [SCRIPT, '--log', file, '--address', '10.1.1.1', '--dns-port', '0', '--http-port', '0', '--https-port', '0'], {
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  let out = '';
  child.stdout.on('data', (chunk) => { out += chunk; });
  const exited = new Promise((resolve) => child.on('exit', (code) => resolve(code)));
  await until(() => out.startsWith('ready'), 'the program to say ready');
  const resolver = new Resolver({ timeout: 2000, tries: 1 });
  resolver.setServers([`127.0.0.1:${/dns=(\d+)/.exec(out)[1]}`]);
  assert.deepEqual(await resolver.resolve4('program.example.org'), ['10.1.1.1']);
  child.kill('SIGTERM');
  assert.equal(await exited, 0);
  assert.equal(lines(file)[0].host, 'program.example.org');
});

test('the sink listens for SIGTERM before it says ready, so a stop sent the moment it is ready ends it with 0', { timeout: 10_000 }, async () => {
  const signals = new EventEmitter();
  let listening = -1;
  const stdout = {
    write(text) {
      if (!text.startsWith('ready')) return;
      listening = signals.listenerCount('SIGTERM');
      signals.emit('SIGTERM');
    },
  };
  assert.equal(await main(['--log', path.join(scratch, 'ordered.jsonl'), '--dns-port', '0', '--http-port', '0', '--https-port', '0'], {
    stdout,
    stderr: sink(),
    signals,
    interfaces: () => ({ eth0: [{ family: 'IPv4', internal: false, address: '127.0.0.1' }] }),
  }), 0);
  assert.equal(listening, 1, 'the SIGTERM listener was in place when ready went out');
});
