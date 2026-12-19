// scripts/integration/stores-sink.mjs: every app store host of an integration
// run, answering each request 403 and logging it as a stores line.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import https from 'node:https';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { USAGE, main } from '../scripts/integration/stores-sink.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = path.join(ROOT, 'scripts/integration/stores-sink.mjs');
const TEST_CA = path.join(ROOT, 'scripts/integration/test-ca.sh');

const scratch = mkdtempSync(path.join(tmpdir(), 'stores-sink-'));
after(() => rmSync(scratch, { recursive: true, force: true }));

const caDir = path.join(scratch, 'ca');
const cert = path.join(caDir, 'server.pem');
const key = path.join(caDir, 'server-key.pem');
let ca;
before(() => {
  execFileSync('bash', [TEST_CA, caDir, 'api.appstoreconnect.apple.com', 'connect-api.cloud.huawei.com'], { stdio: 'pipe' });
  ca = readFileSync(path.join(caDir, 'ca.pem'));
});

function sink() {
  return { text: '', write(chunk) { this.text += chunk; } };
}

/** One HTTPS request to PORT as HOST; resolves to `{ status, text }`. */
function ask(port, host, method, target) {
  return new Promise((resolve, reject) => {
    const request = https.request({ host: '127.0.0.1', port, path: target, method, ca, servername: host, headers: { host } }, (response) => {
      let text = '';
      response.on('data', (chunk) => { text += chunk; });
      response.on('end', () => resolve({ status: response.statusCode, text }));
    });
    request.on('error', reject);
    request.end();
  });
}

test('every request gets 403 naming the host, and is one stores line', async () => {
  const log = path.join(scratch, 'stores.jsonl');
  const stdout = sink();
  let stop;
  const exit = main(['--log', log, '--cert', cert, '--key', key, '--port', '0'], { stdout, stderr: sink(), stopped: new Promise((resolve) => { stop = resolve; }) });
  const deadline = Date.now() + 10_000;
  while (!stdout.text.startsWith('ready')) {
    if (Date.now() > deadline) assert.fail('never ready');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.match(stdout.text, /^ready port=\d+ service=stores\n$/);
  const port = Number(/port=(\d+)/.exec(stdout.text)[1]);
  const first = await ask(port, 'api.appstoreconnect.apple.com', 'GET', '/v1/apps');
  const second = await ask(port, 'connect-api.cloud.huawei.com', 'POST', '/api/oauth2/v1/token');
  assert.equal(first.status, 403);
  assert.equal(first.text, 'stores sink: api.appstoreconnect.apple.com is an app store, which an integration run never reaches\n');
  assert.equal(second.status, 403);
  stop();
  assert.equal(await exit, 0);
  assert.deepEqual(readFileSync(log, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)), [
    { service: 'stores', host: 'api.appstoreconnect.apple.com', method: 'GET', path: '/v1/apps', status: 403 },
    { service: 'stores', host: 'connect-api.cloud.huawei.com', method: 'POST', path: '/api/oauth2/v1/token', status: 403 },
  ]);
});

test('a usage error exits 2 with its own usage', async () => {
  const stderr = sink();
  assert.equal(await main(['--log', 'l'], { stderr }), 2);
  assert.equal(stderr.text, `${USAGE}\n`);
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
  assert.equal(await new Promise((resolve) => child.on('exit', resolve)), 0);
});
