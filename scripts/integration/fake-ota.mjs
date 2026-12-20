#!/usr/bin/env node
// The fake OTA update server: the routes eoas 3.2.8 calls when it publishes an
// update, and the manifest route scripts/ota/smoke.sh asks, answered from
// in-memory state, as the self-hosted server (xprem, which was expo-open-ota)
// answers them at v3.2.8. It stands in for the real image, which cannot run
// sealed (docs: .superpowers/sdd/2026-12-01-isolated-integration-tests/ota-scope.md).
//
// Citations: `eoas:<file>:<line>` is package/dist/<file> inside
// eoas-3.2.8.tgz (`npm pack eoas@3.2.8`); `xprem:<file>:<line>` is
// github.com/mercuretechnologies/xprem at tag v3.2.8. The fake behaves as the
// server in database mode (a CLI token, sent as a Bearer token; publish groups
// and rollouts echoed), with one app, --app-id, whose channels map to the
// branch of the same name.
//
// The state, answered at GET /__state as assert-run reads it:
//
//   { ota: { ios: [{ updateId, branch, runtimeVersion, status ('uploading' or
//                    'finished'), rolloutPercentage, files, uploaded }],
//            android: [...same...],
//            manifests: [{ channel, platform, runtimeVersion, status, served
//                          ('manifest', 'noUpdateAvailable' or null) }] } }
//
// Every request is one `{ service: "ota", host, method, path, status }` line
// in the log (llm-stub.mjs's loggedHandler).

import { randomUUID } from 'node:crypto';
import { appendFileSync, readFileSync } from 'node:fs';
import https from 'node:https';
import { parseArgs } from 'node:util';
import { loggedHandler } from './llm-stub.mjs';

export const USAGE = 'usage: fake-ota.mjs --log FILE --cert FILE --key FILE --app-id ID --token TOKEN [--port N]';

/** The header a local upload's token rides in (xprem:internal/bucket/upload.go:22). */
export const UPLOAD_TOKEN_HEADER = 'local-upload-token';

const PLATFORMS = ['ios', 'android'];

/** An empty state. */
export function initialState() {
  return { updates: [], manifests: [] };
}

/** STATE as assert-run reads it: the updates per platform, and the manifests asked for. */
export function stateView(state) {
  const view = (platform) =>
    state.updates
      .filter((update) => update.platform === platform)
      .map(({ updateId, branch, runtimeVersion, status, rolloutPercentage, files, uploaded }) => ({
        updateId,
        branch,
        runtimeVersion,
        status,
        rolloutPercentage,
        files: files.length,
        uploaded: uploaded.length,
      }));
  return { ota: { ios: view('ios'), android: view('android'), manifests: state.manifests } };
}

/** Go's http.Error: a text/plain body ending in a newline. */
function plain(response, status, text) {
  response.writeHead(status, { 'content-type': 'text/plain; charset=utf-8', 'x-content-type-options': 'nosniff' });
  response.end(`${text}\n`);
}

/** RenderError, an RFC 7807 body (xprem:internal/handlers/errors.go:19-27). */
function problem(response, status, title, detail) {
  response.writeHead(status, { 'content-type': 'application/problem+json; charset=utf-8' });
  response.end(`${JSON.stringify({ title, status, detail })}\n`);
}

/** A JSON body with STATUS and any extra HEADERS. */
function json(response, status, payload, headers = {}) {
  response.writeHead(status, { 'content-type': 'application/json', ...headers });
  response.end(`${JSON.stringify(payload)}\n`);
}

/** The whole body of REQUEST, as one buffer. */
async function readBody(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  return Buffer.concat(chunks);
}

/** The platform VALUE names, or null (types.ParsePlatform, xprem:internal/types/types.go:31-37). */
function platformOf(value) {
  return PLATFORMS.includes(value) ? value : null;
}

/** An upload token for one file of one update; the real one is a signed JWT (xprem:internal/bucket/upload.go:47-61). */
function uploadToken(claims) {
  return Buffer.from(JSON.stringify(claims)).toString('base64url');
}

/** The claims of TOKEN, or null for one this fake did not mint. */
function readUploadToken(token) {
  try {
    const claims = JSON.parse(Buffer.from(token, 'base64url').toString());
    return typeof claims.branch === 'string' && claims.branch ? claims : null;
  } catch {
    return null;
  }
}

/**
 * One expo-updates multipart/mixed body with a single part NAME holding
 * CONTENT (xprem:internal/services/expo_protocol_service.go:133-144, :181-190,
 * :249-272).
 */
function multipart(response, protocolVersion, name, content, headers = {}) {
  const boundary = randomUUID().replaceAll('-', '');
  const body = [
    `--${boundary}`,
    `content-disposition: form-data; name="${name}"`,
    'content-type: application/json; charset=utf-8',
    '',
    JSON.stringify(content),
    `--${boundary}--`,
    '',
  ].join('\r\n');
  response.writeHead(200, {
    'expo-protocol-version': String(protocolVersion),
    'expo-sfv-version': '0',
    'cache-control': 'private, max-age=0',
    'content-type': `multipart/mixed; boundary=${boundary}`,
    ...headers,
  });
  response.end(body);
}

/** The manifest of a finished UPDATE served from ORIGIN (types.UpdateManifest, xprem:internal/types/types.go:202-265). */
function manifestOf(update, origin) {
  const asset = (file) => ({
    hash: file.hash,
    key: file.key,
    fileExtension: `.${file.ext}`,
    contentType: file.role === 'launch' ? 'application/javascript' : 'application/octet-stream',
    url: `${origin}/assets?asset=${encodeURIComponent(file.path)}&runtimeVersion=${encodeURIComponent(update.runtimeVersion)}&platform=${update.platform}`,
  });
  return {
    id: update.uuid,
    createdAt: update.createdAt,
    runtimeVersion: update.runtimeVersion,
    metadata: {},
    assets: update.files.filter((file) => file.role === 'asset').map(asset),
    launchAsset: asset(update.files.find((file) => file.role === 'launch')),
    extra: { expoClient: {}, branch: update.branch },
  };
}

/**
 * The request handler over STATE for the app APP_ID publishing with TOKEN.
 * It answers HOST's own origin in the upload URLs it hands out: eoas uploads
 * through multipart only to `${serverUrl}/${appId}/uploadLocalFile`
 * (eoas:commands/publish.js:360), where the real server writes BASE_URL
 * (xprem:internal/bucket/upload.go:35-44).
 */
export function createFakeOta({ appId, token, state }) {
  return async (request, response) => {
    const url = new URL(request.url, `https://${request.headers.host}`);
    const origin = `https://${request.headers.host}`;
    const segments = url.pathname.split('/').slice(1);

    // The infrastructure route (xprem:internal/router/routes_infra.go:21).
    if (request.method === 'GET' && url.pathname === '/hc') return plain(response, 200, 'OK');
    // The fake's own: its state, for run.sh to save beside the run.
    if (request.method === 'GET' && url.pathname === '/__state') return json(response, 200, stateView(state));
    if (request.method === 'GET' && url.pathname === '/manifest') return manifest(request, response, url, origin);

    // The publish routes, under /{APP_ID} (xprem:internal/router/routes_publish.go:15-37).
    const [pathApp, action, branch, ...rest] = segments;
    const route = `${request.method} ${action}`;
    const known =
      rest.length === 0 &&
      ((route === 'POST requestUploadUrl' && branch) ||
        (route === 'POST markUpdateAsUploaded' && branch) ||
        (route === 'PUT uploadLocalFile' && branch === undefined));
    // Anything else is gorilla/mux's NotFoundHandler, http.NotFound.
    if (!known) return plain(response, 404, '404 page not found');
    // AppResolverMiddleware runs before the route's guard (xprem:internal/middleware/app_middleware.go:15-31).
    if (pathApp !== appId) return problem(response, 404, 'Not Found', 'app not found');
    // The guard: the CLI credential first, a Bearer token (eoas:lib/auth.js:72-77,
    // xprem:internal/helpers/auth.go:33-43), refused 401 whatever the reason
    // (xprem:internal/router/access_publish.go:61-68, xprem:internal/handlers/errors.go:70-80).
    if (request.headers.authorization !== `Bearer ${token}`) return plain(response, 401, 'Error validating auth');
    if (action === 'requestUploadUrl') return requestUploadUrl(request, response, url, branch, origin);
    if (action === 'markUpdateAsUploaded') return markUpdateAsUploaded(response, url, branch);
    return uploadLocalFile(request, response);
  };

  // POST /{APP_ID}/requestUploadUrl/{BRANCH}?runtimeVersion&platform&commitHash[&rolloutPercentage][&publishGroup]
  // with `{ files, sourcemap?, message? }`: sent at eoas:commands/publish.js:311-325
  // through eoas:lib/assets.js:325-373; answered at
  // xprem:internal/handlers/upload_handler.go:255-398.
  async function requestUploadUrl(request, response, url, branch, origin) {
    const query = url.searchParams;
    const platform = platformOf(query.get('platform'));
    if (!platform) return plain(response, 400, 'Invalid platform');
    const runtimeVersion = query.get('runtimeVersion');
    if (!runtimeVersion) return plain(response, 400, 'No runtime version provided');
    let rolloutPercentage;
    if (query.has('rolloutPercentage')) {
      const raw = query.get('rolloutPercentage');
      if (!/^\d+$/.test(raw) || Number(raw) < 1 || Number(raw) > 100) {
        return plain(response, 400, 'Invalid rolloutPercentage: must be an integer between 1 and 100');
      }
      // 100 is a plain publish, treated as absent (upload_handler.go:292-305).
      if (Number(raw) < 100) rolloutPercentage = Number(raw);
    }
    const publishGroup = query.get('publishGroup') || undefined;
    if (publishGroup && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(publishGroup)) {
      return plain(response, 400, 'invalid publishGroup: must be a UUID');
    }
    let body;
    try {
      body = JSON.parse((await readBody(request)).toString());
    } catch {
      return plain(response, 400, 'Invalid JSON body');
    }
    const files = Array.isArray(body?.files) ? body.files : [];
    if (files.length === 0) return plain(response, 400, 'No file names provided');
    // The real server asks only for what its content store lacks; the fake
    // asks for every file, and the source map when one is sent.
    const wanted = body.sourcemap ? [...files, body.sourcemap] : files;
    // Each is named by its path below: an entry without one (an eoas whose
    // body changed shape) is refused here, never a TypeError that fails the request.
    if (!wanted.every((file) => typeof file?.path === 'string' && file.path !== '')) {
      return plain(response, 400, 'Invalid file: every file and the source map need a path');
    }
    if (!files.some((file) => file.role === 'launch')) return plain(response, 400, 'a publish needs a launch asset');

    const updateId = state.updates.length + 1;
    const uploadRequests = wanted.map((file) => ({
      requestUploadUrl: `${origin}/${appId}/uploadLocalFile`,
      fileName: file.path.split('/').pop(),
      filePath: `${appId}/${branch}/${runtimeVersion}/${updateId}/${file.path}`,
      originalFileName: file.path,
      hash: file.hash,
      headers: { [UPLOAD_TOKEN_HEADER]: uploadToken({ appId, branch, updateId, path: file.path }) },
    }));
    state.updates.push({
      updateId,
      branch,
      platform,
      runtimeVersion,
      status: 'uploading',
      rolloutPercentage: rolloutPercentage ?? 100,
      files,
      wanted: wanted.map((file) => file.path),
      uploaded: [],
      createdAt: new Date().toISOString(),
    });
    return json(response, 200, { updateId, uploadRequests, rolloutPercentage, publishGroup }, { 'expo-update-id': String(updateId) });
  }

  // PUT /{APP_ID}/uploadLocalFile, multipart, one file per request: sent at
  // eoas:commands/publish.js:360-387; answered at
  // xprem:internal/handlers/upload_handler.go:179-242.
  async function uploadLocalFile(request, response) {
    // The guard reads the branch from the token; none is a 403
    // (access_publish.go:50-59, xprem:internal/router/access_cli.go:21-24).
    const claims = readUploadToken(request.headers[UPLOAD_TOKEN_HEADER] ?? '');
    if (!claims) return problem(response, 403, 'Forbidden', 'This route requires a branch');
    if (claims.appId !== appId) return plain(response, 403, 'Upload token does not match this app');
    const update = state.updates.find((item) => item.updateId === claims.updateId);
    if (!update || !update.wanted.includes(claims.path)) return plain(response, 400, 'Error validating upload token');
    let file;
    try {
      const form = await new Response(await readBody(request), { headers: { 'content-type': request.headers['content-type'] ?? '' } }).formData();
      file = [...form.values()].find((value) => typeof value !== 'string');
    } catch {
      file = undefined;
    }
    if (!file) return plain(response, 400, 'Error retrieving file from form');
    update.uploaded.push(claims.path);
    response.writeHead(200);
    return response.end();
  }

  // POST /{APP_ID}/markUpdateAsUploaded/{BRANCH}?platform&updateId&runtimeVersion:
  // sent at eoas:commands/publish.js:436-447, its `updateUUID` read at
  // eoas:lib/updateMetadata.js:10-18; answered at
  // xprem:internal/handlers/upload_handler.go:107-177.
  function markUpdateAsUploaded(response, url, branch) {
    const query = url.searchParams;
    const platform = platformOf(query.get('platform'));
    if (!platform) return plain(response, 400, 'Invalid platform');
    const runtimeVersion = query.get('runtimeVersion');
    if (!runtimeVersion) return plain(response, 400, 'No runtime version provided');
    const updateId = query.get('updateId');
    if (!updateId) return plain(response, 400, 'No update id provided');
    const update = state.updates.find(
      (item) => String(item.updateId) === updateId && item.branch === branch && item.platform === platform && item.runtimeVersion === runtimeVersion,
    );
    if (!update) return plain(response, 400, 'invalid update: no such update');
    const missing = update.wanted.filter((path) => !update.uploaded.includes(path));
    if (missing.length > 0) return plain(response, 400, `invalid update: not uploaded: ${missing.join(', ')}`);
    update.status = 'finished';
    update.uuid = randomUUID();
    return json(response, 200, { updateUUID: update.uuid });
  }

  // GET /manifest with the expo-* headers: asked by scripts/ota/smoke.sh:54-61
  // (and every expo-updates client); read at
  // xprem:internal/handlers/manifest_handler.go:139-188, answered at :204-260
  // and xprem:internal/services/expo_protocol_service.go:196-237, :301-324.
  function manifest(request, response, url, origin) {
    const header = (name) => request.headers[name] ?? '';
    // No legacy fallback app is configured, so a request without the header
    // is refused (manifest_handler.go:92-97, :140-143).
    const requestedApp = header('expo-app-id');
    if (!requestedApp) return plain(response, 400, 'No app id provided');
    const channel = header('expo-channel-name');
    if (!channel) return plain(response, 400, 'No channel name provided');
    if (!/^[+-]?\d+$/.test(header('expo-protocol-version'))) return plain(response, 400, 'Invalid protocol version');
    const protocolVersion = Number(header('expo-protocol-version'));
    const platform = platformOf(header('expo-platform') || url.searchParams.get('platform'));
    if (!platform) return plain(response, 400, 'Invalid platform');
    const runtimeVersion = header('expo-runtime-version') || url.searchParams.get('runtimeVersion');
    if (!runtimeVersion) return plain(response, 400, 'No runtime version provided');

    const record = (status, served) => state.manifests.push({ channel, platform, runtimeVersion, status, served });
    if (requestedApp !== appId) {
      record(404, null);
      return plain(response, 404, 'Unknown app id');
    }
    // The channel maps to the branch of its name, once that branch has a
    // finished update; until then it has no mapping (expo_protocol_service.go:321-324).
    const finished = state.updates.filter((update) => update.status === 'finished' && update.branch === channel);
    if (finished.length === 0) {
      record(404, null);
      return plain(response, 404, 'No branch mapping found');
    }
    const latest = finished.filter((update) => update.platform === platform && update.runtimeVersion === runtimeVersion).at(-1);
    if (!latest) {
      // noUpdateAvailable: 204 in protocol 0, a directive in protocol 1 (expo_protocol_service.go:301-308).
      if (protocolVersion === 0) {
        record(204, 'noUpdateAvailable');
        response.writeHead(204);
        return response.end();
      }
      record(200, 'noUpdateAvailable');
      return multipart(response, protocolVersion, 'directive', { type: 'noUpdateAvailable' });
    }
    record(200, 'manifest');
    return multipart(response, protocolVersion, 'manifest', manifestOf(latest, origin), { 'expo-manifest-filters': `branch="${latest.branch}"` });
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

/**
 * The whole program, resolving to its exit code once it stops. Its streams,
 * the log writer and the stop signal arrive through the second argument, so
 * the tests reach every path in-process.
 */
export async function main(argv, { stdout = process.stdout, stderr = process.stderr, append = appendFileSync, stopped, signals = process } = {}) {
  let values;
  try {
    ({ values } = parseArgs({
      args: argv,
      options: {
        log: { type: 'string' },
        cert: { type: 'string' },
        key: { type: 'string' },
        'app-id': { type: 'string' },
        token: { type: 'string' },
        port: { type: 'string', default: '443' },
      },
    }));
  } catch (error) {
    stderr.write(`${error.message}\n${USAGE}\n`);
    return 2;
  }
  const port = /^\d+$/.test(values.port) && Number(values.port) <= 65535 ? Number(values.port) : null;
  if (!values.log || !values.cert || !values.key || !values['app-id'] || !values.token || port === null) {
    stderr.write(`${USAGE}\n`);
    return 2;
  }
  const file = values.log;
  let server;
  try {
    const handler = createFakeOta({ appId: values['app-id'], token: values.token, state: initialState() });
    const log = (entry) => append(file, `${JSON.stringify(entry)}\n`);
    server = https.createServer({ cert: readFileSync(values.cert), key: readFileSync(values.key) }, loggedHandler('ota', handler, log));
  } catch (error) {
    stderr.write(`fake-ota: ${error.message}\n`);
    return 1;
  }
  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, '0.0.0.0', resolve);
    });
  } catch (error) {
    stderr.write(`fake-ota: could not listen on port ${port}: ${error.message}\n`);
    return 1;
  }
  const stop = stopped ?? whenSignalled(signals);
  stdout.write(`ready port=${server.address().port} service=ota\n`);
  await stop;
  await new Promise((resolve) => {
    server.close(() => resolve());
    server.closeAllConnections();
  });
  return 0;
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2));
