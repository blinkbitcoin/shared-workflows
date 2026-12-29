// scripts/integration/llm-stub.mjs: the AI provider of an integration run,
// answering as api.openai.com and api.anthropic.com over HTTPS with one fixed
// note, and the HTTPS fake program both it and stores-sink.mjs run through.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { complete as anthropic } from '../packages/app-tooling/dist/lib/llm-anthropic.mjs';
import { complete as openai } from '../packages/app-tooling/dist/lib/llm-openai.mjs';
import { validateReview } from '../packages/app-tooling/dist/lib/security-review.mjs';
import { validate } from '../packages/app-tooling/dist/lib/store-notes-rewrite.mjs';
import { NOTE, USAGE, fixedAnswer, loggedHandler, main, requestedLocales, serveFake } from '../scripts/integration/llm-stub.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = path.join(ROOT, 'scripts/integration/llm-stub.mjs');
const TEST_CA = path.join(ROOT, 'scripts/integration/test-ca.sh');

const scratch = mkdtempSync(path.join(tmpdir(), 'llm-stub-'));
after(() => rmSync(scratch, { recursive: true, force: true }));

const caDir = path.join(scratch, 'ca');
const cert = path.join(caDir, 'server.pem');
const key = path.join(caDir, 'server-key.pem');
let ca;
before(() => {
  execFileSync('bash', [TEST_CA, caDir, 'api.openai.com', 'api.anthropic.com'], { stdio: 'pipe' });
  ca = readFileSync(path.join(caDir, 'ca.pem'));
});

/** A writable stream stand-in that keeps what was written. */
function sink() {
  return { text: '', write(chunk) { this.text += chunk; } };
}

/** The JSON lines in FILE, parsed. */
function lines(file) {
  return readFileSync(file, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line));
}

/** Run main in-process until it says ready; resolves to its port, stop() and the exit code promise. */
async function serve(argv) {
  const stdout = sink();
  const stderr = sink();
  let stop;
  const stopped = new Promise((resolve) => { stop = resolve; });
  const exit = main(argv, { stdout, stderr, stopped });
  const deadline = Date.now() + 10_000;
  while (!/^ready port=\d+/.test(stdout.text)) {
    if (Date.now() > deadline) assert.fail(`never ready: ${stderr.text}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  return { port: Number(/port=(\d+)/.exec(stdout.text)[1]), stdout, stop, exit };
}

/** A fetch that reaches the stub on PORT under the host of the URL, trusting the test authority. */
function fetchVia(port) {
  return (url, { method, headers, body }) => new Promise((resolve, reject) => {
    const target = new URL(url);
    const request = https.request({
      host: '127.0.0.1', port, path: `${target.pathname}${target.search}`, method, ca,
      servername: target.hostname, headers: { ...headers, host: target.hostname },
    }, (response) => {
      let text = '';
      response.on('data', (chunk) => { text += chunk; });
      response.on('end', () => resolve({ ok: response.statusCode < 300, status: response.statusCode, json: async () => JSON.parse(text) }));
    });
    request.on('error', reject);
    request.end(body);
  });
}

test('requestedLocales reads the Locales line of the last user turn, and nothing without one', () => {
  assert.deepEqual(requestedLocales({ messages: [{ role: 'user', content: 'x\nLocales: en-US, de\n' }] }), ['en-US', 'de']);
  assert.deepEqual(requestedLocales({ messages: [{ role: 'system', content: 'Locales: fr' }, { role: 'user', content: 'diff' }] }), []);
  assert.deepEqual(requestedLocales({ messages: [{ role: 'user', content: [{ type: 'text', text: 'Locales: fr' }] }] }), []);
  assert.deepEqual(requestedLocales({}), []);
});

test('the fixed answer passes both the security review and the store notes validators', () => {
  const answer = fixedAnswer({ messages: [{ role: 'user', content: 'Changes:\n\nLocales: en-US, de' }] });
  assert.deepEqual(validateReview(answer, new Set()), { findings: [] });
  assert.deepEqual(validate(answer, ['en-US', 'de']), { notes: { 'en-US': NOTE, de: NOTE } });
  assert.deepEqual(JSON.parse(fixedAnswer({})), { findings: [] });
});

test('both adapters take the note over HTTPS, and each request is one llm line', async () => {
  const log = path.join(scratch, 'both.jsonl');
  const running = await serve(['--log', log, '--cert', cert, '--key', key, '--port', '0']);
  const fetchImpl = fetchVia(running.port);
  const user = 'Changes in this release:\n- [Fixed] x\n\nLocales: en-US';
  delete process.env.OPENAI_BASE_URL;
  const fromOpenAi = await openai({ system: 's', user, model: 'm', fetchImpl });
  const fromAnthropic = await anthropic({ system: 's', user, model: 'm', fetchImpl });
  for (const text of [fromOpenAi, fromAnthropic]) assert.deepEqual(JSON.parse(text), { findings: [], 'en-US': NOTE });
  running.stop();
  assert.equal(await running.exit, 0);
  assert.deepEqual(lines(log), [
    { service: 'llm', host: 'api.openai.com', method: 'POST', path: '/v1/chat/completions', status: 200 },
    { service: 'llm', host: 'api.anthropic.com', method: 'POST', path: '/v1/messages', status: 200 },
  ]);
});

test('loggedHandler logs the host without its port, in lower case, and (no name) without one', async () => {
  const logged = [];
  const handler = loggedHandler('x', (request, response) => { response.writeHead(204); response.end(); }, (entry) => logged.push(entry));
  const { EventEmitter } = await import('node:events');
  for (const host of ['API.Example.com:8443', undefined]) {
    const response = Object.assign(new EventEmitter(), { statusCode: 0, writeHead(status) { this.statusCode = status; }, end() { this.emit('finish'); } });
    handler({ headers: host ? { host } : {}, method: 'GET', url: '/p' }, response);
  }
  assert.deepEqual(logged, [
    { service: 'x', host: 'api.example.com', method: 'GET', path: '/p', status: 204 },
    { service: 'x', host: '(no name)', method: 'GET', path: '/p', status: 204 },
  ]);
});

test('loggedHandler answers a handler that rejects or throws with 500, logs it as an error, and goes on answering', async () => {
  const logged = [];
  const handler = loggedHandler('x', async (request, response) => {
    if (request.url === '/rejects') throw new Error('no such file');
    response.writeHead(204);
    response.end();
  }, (entry) => logged.push(entry));
  const throwing = loggedHandler('y', () => { throw new Error('at once'); }, (entry) => logged.push(entry));
  const server = http.createServer((request, response) => (request.url === '/throws' ? throwing : handler)(request, response));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const ask = (target) => fetch(`http://127.0.0.1:${server.address().port}${target}`).then(async (answer) => [answer.status, await answer.text()]);
  try {
    assert.deepEqual(await ask('/rejects'), [500, 'the fake x failed: no such file\n']);
    assert.deepEqual(await ask('/throws'), [500, 'the fake y failed: at once\n']);
    assert.deepEqual(await ask('/fine'), [204, '']);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
  assert.deepEqual(logged.map(({ host, ...entry }) => entry), [
    { service: 'x', method: 'GET', path: '/rejects', status: 500, outcome: 'error', reason: 'no such file' },
    { service: 'y', method: 'GET', path: '/throws', status: 500, outcome: 'error', reason: 'at once' },
    { service: 'x', method: 'GET', path: '/fine', status: 204 },
  ]);
});

test('loggedHandler ends the connection of a handler that fails after its headers went out, and logs that once', async () => {
  const logged = [];
  let failed;
  const done = new Promise((resolve) => { failed = resolve; });
  const handler = loggedHandler('x', async (request, response) => {
    response.writeHead(200, { 'content-length': '10' });
    response.write('half');
    throw new Error('broke off');
  }, (entry) => { logged.push(entry); failed(); });
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    await assert.rejects(fetch(`http://127.0.0.1:${server.address().port}/half`).then((answer) => answer.text()));
    await done;
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
  assert.deepEqual(logged.map(({ host, ...entry }) => entry), [
    { service: 'x', method: 'GET', path: '/half', status: 200, outcome: 'error', reason: 'broke off' },
  ]);
});

test('loggedHandler ends the connection when the log of a failed request fails too', { timeout: 10_000 }, async () => {
  const { EventEmitter } = await import('node:events');
  // Ended once for the failed handler, and once more by the guard the failed log reaches.
  let destroyed;
  const gone = new Promise((resolve) => { destroyed = resolve; });
  let ends = 0;
  const response = Object.assign(new EventEmitter(), { statusCode: 200, headersSent: true, destroy() { ends += 1; if (ends === 2) destroyed(); } });
  const handler = loggedHandler('x', () => Promise.reject(new Error('broke off')), () => { throw new Error('disk full'); });
  handler({ headers: {}, method: 'GET', url: '/p' }, response);
  await gone;
  assert.equal(ends, 2);
});

test('a usage error exits 2 naming the usage', async () => {
  for (const argv of [['--nope'], ['--log', 'l', '--cert', 'c'], ['--log', 'l', '--cert', 'c', '--key', 'k', '--port', 'x'], ['--log', 'l', '--cert', 'c', '--key', 'k', '--port', '70000']]) {
    const stderr = sink();
    assert.equal(await main(argv, { stderr }), 2, argv.join(' '));
    assert.match(stderr.text, new RegExp(USAGE.replace(/[.[\]|]/g, '\\$&')));
  }
});

test('a certificate it cannot read exits 1 naming it', async () => {
  const stderr = sink();
  assert.equal(await main(['--log', 'l', '--cert', path.join(scratch, 'missing.pem'), '--key', key], { stderr }), 1);
  assert.match(stderr.text, /^llm-stub: .*missing\.pem/);
});

test('a port it cannot listen on exits 1 naming the port', async () => {
  const running = await serve(['--log', path.join(scratch, 'busy.jsonl'), '--cert', cert, '--key', key, '--port', '0']);
  const stderr = sink();
  assert.equal(await main(['--log', 'l', '--cert', cert, '--key', key, '--port', String(running.port)], { stderr }), 1);
  assert.match(stderr.text, new RegExp(`^llm-stub: could not listen on port ${running.port}`));
  running.stop();
  await running.exit;
});

test('serveFake listens on 443 by default', async () => {
  const stderr = sink();
  const code = await serveFake(['--log', 'l', '--cert', cert, '--key', key], { stderr }, {
    name: 'probe', service: 'probe', usage: 'u', handler: () => {}, listen: (server, port) => Promise.reject(new Error(`asked for ${port}`)),
  });
  assert.equal(code, 1);
  assert.match(stderr.text, /could not listen on port 443: asked for 443/);
});

test('run as a program, it says ready and stops on SIGTERM with exit 0', async () => {
  const child = spawn(process.execPath, [SCRIPT, '--log', path.join(scratch, 'program.jsonl'), '--cert', cert, '--key', key, '--port', '0']);
  let out = '';
  child.stdout.on('data', (chunk) => { out += chunk; });
  const deadline = Date.now() + 10_000;
  while (!out.startsWith('ready')) {
    if (Date.now() > deadline) assert.fail('the program never said ready');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  child.kill('SIGTERM');
  const code = await new Promise((resolve) => child.on('exit', resolve));
  assert.equal(code, 0);
  assert.match(out, /^ready port=\d+ service=llm\n$/);
});

test('the stub listens for SIGTERM before it says ready, so a stop sent the moment it is ready ends it with 0', { timeout: 10_000 }, async () => {
  const signals = new EventEmitter();
  let listening = -1;
  const stdout = {
    write(text) {
      if (!text.startsWith('ready')) return;
      listening = signals.listenerCount('SIGTERM');
      signals.emit('SIGTERM');
    },
  };
  assert.equal(await main(['--log', path.join(scratch, 'ordered.jsonl'), '--cert', cert, '--key', key, '--port', '0'], { stdout, stderr: sink(), signals }), 0);
  assert.equal(listening, 1, 'the SIGTERM listener was in place when ready went out');
});
