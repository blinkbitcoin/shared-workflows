import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import https from 'node:https';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { UPLOAD_TOKEN_HEADER, USAGE, main } from '../scripts/integration/fake-ota.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = path.join(ROOT, 'scripts/integration/fake-ota.mjs');
const TEST_CA = path.join(ROOT, 'scripts/integration/test-ca.sh');
const HOST = 'updates.integration.test';
const APP = 'rnmt-integration';
const TOKEN = 'ota-publish-token';
const AUTH = { authorization: `Bearer ${TOKEN}` };

const scratch = mkdtempSync(path.join(tmpdir(), 'fake-ota-'));
after(() => rmSync(scratch, { recursive: true, force: true }));

const caDir = path.join(scratch, 'ca');
const cert = path.join(caDir, 'server.pem');
const key = path.join(caDir, 'server-key.pem');
let ca;
before(() => {
  execFileSync('bash', [TEST_CA, caDir, HOST], { stdio: 'pipe' });
  ca = readFileSync(path.join(caDir, 'ca.pem'));
});

function sink() {
  return { text: '', write(chunk) { this.text += chunk; } };
}

/** Start the fake in-process; resolves to `{ port, log, stop }`, where stop resolves to the exit code. */
async function start() {
  const log = path.join(scratch, `ota-${Math.random().toString(36).slice(2)}.jsonl`);
  const stdout = sink();
  let signal;
  const exit = main(['--log', log, '--cert', cert, '--key', key, '--app-id', APP, '--token', TOKEN, '--port', '0'], {
    stdout,
    stderr: sink(),
    stopped: new Promise((resolve) => { signal = resolve; }),
  });
  const deadline = Date.now() + 10_000;
  while (!stdout.text.startsWith('ready')) {
    if (Date.now() > deadline) assert.fail('the fake never said ready');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.match(stdout.text, /^ready port=\d+ service=ota\n$/, 'the ready line names the port and the service');
  const port = Number(/port=(\d+)/.exec(stdout.text)[1]);
  return { port, log, stop: () => { signal(); return exit; } };
}

/** One HTTPS request to PORT as HOST; resolves to `{ status, headers, text }`. */
function ask(port, method, target, { headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const request = https.request({ host: '127.0.0.1', port, path: target, method, ca, servername: HOST, headers: { host: HOST, ...headers } }, (response) => {
      let text = '';
      response.on('data', (chunk) => { text += chunk; });
      response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, text }));
    });
    request.on('error', reject);
    request.end(body);
  });
}

/** The file list eoas sends for PLATFORM (eoas:lib/assets.js:31-46). */
function filesFor(platform) {
  return [
    { path: 'metadata.json', hash: 'm1', role: 'config' },
    { path: 'expoConfig.json', hash: 'e1', role: 'config' },
    { path: `_expo/static/js/${platform}/index-1.hbc`, hash: `h-${platform}`, key: 'a'.repeat(32), ext: 'hbc', role: 'launch' },
    { path: 'assets/icon.png', hash: 'i1', key: 'b'.repeat(32), ext: 'png', role: 'asset' },
  ];
}

/** A multipart body like eoas's form-data upload; resolves to `{ body, type }`. */
async function multipartBody(name, content, asFile = true) {
  const form = new FormData();
  if (asFile) form.append(name, new Blob([content]), name);
  else form.append(name, content);
  const request = new Request('https://x/', { method: 'PUT', body: form });
  return { body: Buffer.from(await request.arrayBuffer()), type: request.headers.get('content-type') };
}

/** One platform's publish, the requests eoas makes (eoas:commands/publish.js:311-447); resolves to the update's UUID. */
async function publish(port, platform, { runtimeVersion = 'rt-1', branch = 'internal', query = '', sourcemap } = {}) {
  const asked = await ask(port, 'POST', `/${APP}/requestUploadUrl/${branch}?runtimeVersion=${runtimeVersion}&platform=${platform}&commitHash=abc${query}`, {
    headers: { ...AUTH, 'content-type': 'application/json' },
    body: JSON.stringify({ files: filesFor(platform), sourcemap }),
  });
  assert.equal(asked.status, 200, asked.text);
  const answer = JSON.parse(asked.text);
  assert.equal(asked.headers['expo-update-id'], String(answer.updateId), 'the update id rides a header too');
  for (const item of answer.uploadRequests) {
    assert.equal(item.requestUploadUrl, `https://${HOST}/${APP}/uploadLocalFile`, 'a local upload URL, so eoas sends multipart');
    assert.equal(item.fileName, path.basename(item.originalFileName), 'eoas refuses a fileName that is not the basename');
    const { body, type } = await multipartBody(item.fileName, `bytes of ${item.originalFileName}`);
    const put = await ask(port, 'PUT', new URL(item.requestUploadUrl).pathname, { headers: { ...item.headers, ...AUTH, 'content-type': type }, body });
    assert.equal(put.status, 200, put.text);
  }
  const marked = await ask(port, 'POST', `/${APP}/markUpdateAsUploaded/${branch}?platform=${platform}&updateId=${answer.updateId}&runtimeVersion=${runtimeVersion}`, {
    headers: { ...AUTH, 'content-type': 'application/json' },
  });
  assert.equal(marked.status, 200, marked.text);
  return { answer, uuid: JSON.parse(marked.text).updateUUID };
}

/** The manifest request smoke.sh makes, plus the app id. */
function manifestHeaders(platform, runtimeVersion, extra = {}) {
  return {
    'expo-app-id': APP,
    'expo-channel-name': 'internal',
    'expo-platform': platform,
    'expo-protocol-version': '1',
    'expo-api-version': '1',
    'expo-runtime-version': runtimeVersion,
    accept: 'multipart/mixed',
    ...extra,
  };
}

/** The one JSON part of a multipart/mixed body. */
function onlyPart(response) {
  const boundary = /boundary=(\w+)/.exec(response.headers['content-type'])[1];
  const parts = response.text.split(`--${boundary}`).slice(1, -1);
  assert.equal(parts.length, 1, 'one part');
  const [head, body] = parts[0].split('\r\n\r\n');
  return { head, content: JSON.parse(body.trim()) };
}

test('a full publish for iOS and Android, then the manifest, and the state', async () => {
  const fake = await start();
  const ios = await publish(fake.port, 'ios', { query: '&rolloutPercentage=50&publishGroup=0b5d4b1e-2c6f-4f7e-9a3e-1f2d3c4b5a69', sourcemap: { path: '_expo/static/js/ios/index-1.hbc.map', hash: 's1' } });
  assert.equal(ios.answer.rolloutPercentage, 50, 'a rollout under 100 is echoed, or eoas aborts');
  assert.equal(ios.answer.publishGroup, '0b5d4b1e-2c6f-4f7e-9a3e-1f2d3c4b5a69', 'the publish group is echoed');
  assert.equal(ios.answer.uploadRequests.length, 5, 'every file and the source map');
  const android = await publish(fake.port, 'android', { query: '&rolloutPercentage=100' });
  assert.equal(android.answer.rolloutPercentage, undefined, '100 is a plain publish, not echoed');
  assert.equal(android.answer.publishGroup, undefined, 'no group asked, none echoed');

  const served = await ask(fake.port, 'GET', '/manifest', { headers: manifestHeaders('ios', 'rt-1') });
  assert.equal(served.status, 200, served.text);
  assert.equal(served.headers['expo-protocol-version'], '1');
  assert.equal(served.headers['expo-sfv-version'], '0');
  assert.equal(served.headers['expo-manifest-filters'], 'branch="internal"');
  const { head, content } = onlyPart(served);
  assert.match(head, /name="manifest"/, 'the part is the manifest');
  assert.equal(content.id, ios.uuid, 'the manifest of the finished update');
  assert.equal(content.runtimeVersion, 'rt-1');
  assert.equal(content.launchAsset.fileExtension, '.hbc');
  assert.equal(content.launchAsset.contentType, 'application/javascript');
  assert.equal(content.assets.length, 1, 'the one asset');
  assert.equal(content.assets[0].contentType, 'application/octet-stream');
  assert.deepEqual(content.extra, { expoClient: {}, branch: 'internal' });

  const byQuery = await ask(fake.port, 'GET', '/manifest?platform=android&runtimeVersion=rt-1', {
    headers: manifestHeaders('', '', { 'expo-platform': '', 'expo-runtime-version': '' }),
  });
  assert.equal(onlyPart(byQuery).content.id, android.uuid, 'platform and runtime version may come in the query');

  const other = await ask(fake.port, 'GET', '/manifest', { headers: manifestHeaders('ios', 'rt-2') });
  assert.equal(other.status, 200, 'no update for that runtime version is still a 200 in protocol 1');
  assert.deepEqual(onlyPart(other).content, { type: 'noUpdateAvailable' });
  const legacy = await ask(fake.port, 'GET', '/manifest', { headers: manifestHeaders('ios', 'rt-2', { 'expo-protocol-version': '0' }) });
  assert.equal(legacy.status, 204, 'protocol 0 answers 204');

  const health = await ask(fake.port, 'GET', '/hc');
  assert.equal(health.status, 200);

  const state = JSON.parse((await ask(fake.port, 'GET', '/__state')).text);
  assert.deepEqual(state, {
    ota: {
      ios: [{ updateId: 1, branch: 'internal', runtimeVersion: 'rt-1', status: 'finished', rolloutPercentage: 50, files: 4, uploaded: 5 }],
      android: [{ updateId: 2, branch: 'internal', runtimeVersion: 'rt-1', status: 'finished', rolloutPercentage: 100, files: 4, uploaded: 4 }],
      manifests: [
        { channel: 'internal', platform: 'ios', runtimeVersion: 'rt-1', status: 200, served: 'manifest' },
        { channel: 'internal', platform: 'android', runtimeVersion: 'rt-1', status: 200, served: 'manifest' },
        { channel: 'internal', platform: 'ios', runtimeVersion: 'rt-2', status: 200, served: 'noUpdateAvailable' },
        { channel: 'internal', platform: 'ios', runtimeVersion: 'rt-2', status: 204, served: 'noUpdateAvailable' },
      ],
    },
  });
  assert.equal(await fake.stop(), 0);
  const lines = readFileSync(fake.log, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line));
  assert.ok(lines.every((line) => line.service === 'ota' && line.host === HOST), 'every line is an ota line for the host');
  assert.deepEqual(lines[0], { service: 'ota', host: HOST, method: 'POST', path: `/${APP}/requestUploadUrl/internal?runtimeVersion=rt-1&platform=ios&commitHash=abc&rolloutPercentage=50&publishGroup=0b5d4b1e-2c6f-4f7e-9a3e-1f2d3c4b5a69`, status: 200 }, 'the shared line format');
});

test('a manifest before any publish has no branch mapping, and one for another app is unknown', async () => {
  const fake = await start();
  const before = await ask(fake.port, 'GET', '/manifest', { headers: manifestHeaders('ios', 'rt-1') });
  assert.equal(before.status, 404);
  assert.equal(before.text, 'No branch mapping found\n');
  const unfinished = await ask(fake.port, 'POST', `/${APP}/requestUploadUrl/internal?runtimeVersion=rt-1&platform=ios`, { headers: AUTH, body: JSON.stringify({ files: filesFor('ios') }) });
  assert.equal(unfinished.status, 200);
  assert.equal((await ask(fake.port, 'GET', '/manifest', { headers: manifestHeaders('ios', 'rt-1') })).status, 404, 'an update not yet finished is not served');
  const foreign = await ask(fake.port, 'GET', '/manifest', { headers: manifestHeaders('ios', 'rt-1', { 'expo-app-id': 'someone-else' }) });
  assert.equal(foreign.status, 404);
  assert.equal(foreign.text, 'Unknown app id\n');
  assert.equal(await fake.stop(), 0);
});

test('a manifest request missing a header gets the server\'s 400', async () => {
  const fake = await start();
  const cases = [
    [{ 'expo-app-id': '' }, 'No app id provided'],
    [{ 'expo-channel-name': '' }, 'No channel name provided'],
    [{ 'expo-protocol-version': 'one' }, 'Invalid protocol version'],
    [{ 'expo-platform': 'web' }, 'Invalid platform'],
    [{ 'expo-runtime-version': '' }, 'No runtime version provided'],
  ];
  for (const [extra, message] of cases) {
    const response = await ask(fake.port, 'GET', '/manifest', { headers: manifestHeaders('ios', 'rt-1', extra) });
    assert.equal(response.status, 400, message);
    assert.equal(response.text, `${message}\n`);
  }
  const bare = await ask(fake.port, 'GET', '/manifest');
  assert.equal(bare.text, 'No app id provided\n', 'no header at all');
  assert.equal(await fake.stop(), 0);
});

test('a publish without the token, with a wrong one, or for another app is refused as the server refuses it', async () => {
  const fake = await start();
  const target = `/${APP}/requestUploadUrl/internal?runtimeVersion=rt-1&platform=ios`;
  const body = JSON.stringify({ files: filesFor('ios') });
  const none = await ask(fake.port, 'POST', target, { body });
  assert.equal(none.status, 401);
  assert.equal(none.text, 'Error validating auth\n');
  const wrong = await ask(fake.port, 'POST', target, { headers: { authorization: 'Bearer nope' }, body });
  assert.equal(wrong.status, 401, 'a wrong token');
  const session = await ask(fake.port, 'POST', `/${APP}/markUpdateAsUploaded/internal?platform=ios&updateId=1&runtimeVersion=rt-1`, { headers: { authorization: TOKEN } });
  assert.equal(session.status, 401, 'a token that is not a Bearer token');
  const upload = await ask(fake.port, 'PUT', `/${APP}/uploadLocalFile`);
  assert.equal(upload.status, 401, 'the upload is guarded too');
  const foreign = await ask(fake.port, 'POST', `/someone-else/requestUploadUrl/internal?runtimeVersion=rt-1&platform=ios`, { headers: AUTH, body });
  assert.equal(foreign.status, 404, 'an app the server does not know');
  assert.equal(foreign.headers['content-type'], 'application/problem+json; charset=utf-8');
  assert.deepEqual(JSON.parse(foreign.text), { title: 'Not Found', status: 404, detail: 'app not found' });
  assert.equal(await fake.stop(), 0);
});

test('an unknown route is gorilla/mux\'s 404', async () => {
  const fake = await start();
  for (const [method, target] of [
    ['GET', '/nope'],
    ['GET', `/${APP}/requestUploadUrl/internal`],
    ['POST', `/${APP}/requestUploadUrl`],
    ['POST', `/${APP}/markUpdateAsUploaded/internal/extra`],
    ['PUT', `/${APP}/uploadLocalFile/internal`],
    ['POST', '/manifest'],
  ]) {
    const response = await ask(fake.port, method, target, { headers: AUTH });
    assert.equal(response.status, 404, `${method} ${target}`);
    assert.equal(response.text, '404 page not found\n');
  }
  assert.equal(await fake.stop(), 0);
});

test('requestUploadUrl refuses what the server refuses', async () => {
  const fake = await start();
  const body = JSON.stringify({ files: filesFor('ios') });
  const cases = [
    ['platform=web&runtimeVersion=rt-1', body, 'Invalid platform'],
    ['platform=ios', body, 'No runtime version provided'],
    ['platform=ios&runtimeVersion=rt-1&rolloutPercentage=0', body, 'Invalid rolloutPercentage: must be an integer between 1 and 100'],
    ['platform=ios&runtimeVersion=rt-1&rolloutPercentage=101', body, 'Invalid rolloutPercentage: must be an integer between 1 and 100'],
    ['platform=ios&runtimeVersion=rt-1&rolloutPercentage=half', body, 'Invalid rolloutPercentage: must be an integer between 1 and 100'],
    ['platform=ios&runtimeVersion=rt-1&publishGroup=not-a-uuid', body, 'invalid publishGroup: must be a UUID'],
    ['platform=ios&runtimeVersion=rt-1', '{', 'Invalid JSON body'],
    ['platform=ios&runtimeVersion=rt-1', 'null', 'No file names provided'],
    ['platform=ios&runtimeVersion=rt-1', JSON.stringify({ files: [] }), 'No file names provided'],
    ['platform=ios&runtimeVersion=rt-1', JSON.stringify({ files: filesFor('ios').filter((file) => file.role !== 'launch') }), 'a publish needs a launch asset'],
    // A file or source map with no path: a 400 naming it, never a TypeError that takes the request down.
    ['platform=ios&runtimeVersion=rt-1', JSON.stringify({ files: [{ role: 'launch', hash: 'h' }] }), 'Invalid file: every file and the source map need a path'],
    ['platform=ios&runtimeVersion=rt-1', JSON.stringify({ files: [null, ...filesFor('ios')] }), 'Invalid file: every file and the source map need a path'],
    ['platform=ios&runtimeVersion=rt-1', JSON.stringify({ files: [{ ...filesFor('ios')[2], path: '' }] }), 'Invalid file: every file and the source map need a path'],
    ['platform=ios&runtimeVersion=rt-1', JSON.stringify({ files: filesFor('ios'), sourcemap: { hash: 's1' } }), 'Invalid file: every file and the source map need a path'],
  ];
  for (const [query, payload, message] of cases) {
    const response = await ask(fake.port, 'POST', `/${APP}/requestUploadUrl/internal?${query}`, { headers: AUTH, body: payload });
    assert.equal(response.status, 400, `${query} ${payload}`);
    assert.equal(response.text, `${message}\n`);
  }
  assert.deepEqual(JSON.parse((await ask(fake.port, 'GET', '/__state')).text).ota.ios, [], 'nothing refused is recorded');
  assert.equal(await fake.stop(), 0);
  // Each refusal was answered and logged, and the fake was still there to answer the state.
  const logged = readFileSync(fake.log, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line));
  assert.deepEqual(logged.map((entry) => entry.status), [...cases.map(() => 400), 200]);
});

test('uploadLocalFile and markUpdateAsUploaded refuse what the server refuses', async () => {
  const fake = await start();
  const asked = await ask(fake.port, 'POST', `/${APP}/requestUploadUrl/internal?runtimeVersion=rt-1&platform=ios`, { headers: AUTH, body: JSON.stringify({ files: filesFor('ios') }) });
  const { updateId, uploadRequests } = JSON.parse(asked.text);
  const [first] = uploadRequests;
  const file = await multipartBody(first.fileName, 'bytes');
  const put = (headers, body = file.body) => ask(fake.port, 'PUT', `/${APP}/uploadLocalFile`, { headers: { ...AUTH, ...headers }, body });
  const token = (claims) => Buffer.from(JSON.stringify(claims)).toString('base64url');

  const noToken = await put({ 'content-type': file.type });
  assert.equal(noToken.status, 403, 'no token, no branch');
  assert.equal(JSON.parse(noToken.text).detail, 'This route requires a branch');
  assert.equal((await put({ [UPLOAD_TOKEN_HEADER]: 'garbage', 'content-type': file.type })).status, 403, 'an unreadable token');
  assert.equal((await put({ [UPLOAD_TOKEN_HEADER]: token({ appId: APP, updateId, path: 'metadata.json' }), 'content-type': file.type })).status, 403, 'a token that claims no branch');
  const foreign = await put({ [UPLOAD_TOKEN_HEADER]: token({ appId: 'someone-else', branch: 'internal', updateId, path: 'metadata.json' }), 'content-type': file.type });
  assert.equal(foreign.status, 403);
  assert.equal(foreign.text, 'Upload token does not match this app\n');
  const stray = await put({ [UPLOAD_TOKEN_HEADER]: token({ appId: APP, branch: 'internal', updateId, path: 'elsewhere.txt' }), 'content-type': file.type });
  assert.equal(stray.status, 400, 'a file the update never asked for');
  assert.equal(stray.text, 'Error validating upload token\n');
  assert.equal((await put({ [UPLOAD_TOKEN_HEADER]: token({ appId: APP, branch: 'internal', updateId: 99, path: 'metadata.json' }), 'content-type': file.type })).status, 400, 'an update that does not exist');
  const noType = await put({ ...first.headers });
  assert.equal(noType.status, 400, 'no multipart content type');
  assert.equal(noType.text, 'Error retrieving file from form\n');
  const field = await multipartBody(first.fileName, 'not a file', false);
  assert.equal((await put({ ...first.headers, 'content-type': field.type }, field.body)).status, 400, 'a form with no file in it');

  const mark = (query) => ask(fake.port, 'POST', `/${APP}/markUpdateAsUploaded/internal?${query}`, { headers: AUTH });
  const cases = [
    [`platform=web&updateId=${updateId}&runtimeVersion=rt-1`, 'Invalid platform'],
    [`platform=ios&updateId=${updateId}`, 'No runtime version provided'],
    ['platform=ios&runtimeVersion=rt-1', 'No update id provided'],
    ['platform=ios&updateId=99&runtimeVersion=rt-1', 'invalid update: no such update'],
    [`platform=android&updateId=${updateId}&runtimeVersion=rt-1`, 'invalid update: no such update'],
    [`platform=ios&updateId=${updateId}&runtimeVersion=rt-1`, `invalid update: not uploaded: ${uploadRequests.map((item) => item.originalFileName).join(', ')}`],
  ];
  for (const [query, message] of cases) {
    const response = await mark(query);
    assert.equal(response.status, 400, query);
    assert.equal(response.text, `${message}\n`);
  }
  assert.equal(JSON.parse((await ask(fake.port, 'GET', '/__state')).text).ota.ios[0].status, 'uploading', 'still unfinished');
  assert.equal(await fake.stop(), 0);
});

test('a usage error exits 2 with its own usage', async () => {
  for (const argv of [
    ['--log', 'l'],
    ['--log', 'l', '--cert', cert, '--key', key, '--app-id', APP, '--token', TOKEN, '--port', '70000'],
    ['--log', 'l', '--cert', cert, '--key', key, '--app-id', APP, '--token', TOKEN, '--port', 'eighty'],
  ]) {
    const stderr = sink();
    assert.equal(await main(argv, { stderr }), 2, argv.join(' '));
    assert.equal(stderr.text, `${USAGE}\n`);
  }
  const stderr = sink();
  assert.equal(await main(['--bogus'], { stderr }), 2);
  assert.match(stderr.text, /Unknown option '--bogus'/);
  assert.ok(stderr.text.endsWith(`${USAGE}\n`), 'the usage follows the parse error');
});

test('main exits 1 when the certificate cannot be read, or the port cannot be listened on', async () => {
  const unreadable = sink();
  assert.equal(await main(['--log', 'l', '--cert', path.join(scratch, 'missing.pem'), '--key', key, '--app-id', APP, '--token', TOKEN, '--port', '0'], { stderr: unreadable }), 1);
  assert.match(unreadable.text, /^fake-ota: /);
  const taken = https.createServer({ cert: readFileSync(cert), key: readFileSync(key) });
  await new Promise((resolve) => taken.listen(0, '0.0.0.0', resolve));
  try {
    const busy = sink();
    assert.equal(await main(['--log', 'l', '--cert', cert, '--key', key, '--app-id', APP, '--token', TOKEN, '--port', String(taken.address().port)], { stderr: busy }), 1);
    assert.match(busy.text, new RegExp(`could not listen on port ${taken.address().port}`));
  } finally {
    await new Promise((resolve) => taken.close(resolve));
  }
});

test('run as a program, it says ready and stops on SIGTERM with exit 0', async () => {
  const child = spawn(process.execPath, [SCRIPT, '--log', path.join(scratch, 'program.jsonl'), '--cert', cert, '--key', key, '--app-id', APP, '--token', TOKEN, '--port', '0']);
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

test('the fake listens for SIGTERM before it says ready, so a stop sent the moment it is ready ends it with 0', { timeout: 10_000 }, async () => {
  const signals = new EventEmitter();
  let listening = -1;
  const stdout = {
    write(text) {
      if (!text.startsWith('ready')) return;
      listening = signals.listenerCount('SIGTERM');
      signals.emit('SIGTERM');
    },
  };
  assert.equal(await main(['--log', path.join(scratch, 'ordered.jsonl'), '--cert', cert, '--key', key, '--app-id', APP, '--token', TOKEN, '--port', '0'], { stdout, stderr: sink(), signals }), 0);
  assert.equal(listening, 1, 'the SIGTERM listener was in place when ready went out');
});
