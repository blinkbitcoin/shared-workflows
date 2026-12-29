import assert from 'node:assert/strict';
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { beforeEach, describe, it } from 'node:test';
import { runWebApp, webApp } from '../../../src/runtime/web-app.mts';
import { WORKER_ENV, webMetroConfig } from '../../../src/runtime/web-app-build.mts';
import { PAGE, pageFile } from '../../../src/runtime/web-app-stand-ins.mts';

const require = createRequire(import.meta.url);

/** An app with a Metro that writes down what it was asked to build. */
let rootDir: string;
const put = (file: string, text: string) => {
  const at = path.join(rootDir, file);
  mkdirSync(path.dirname(at), { recursive: true });
  writeFileSync(at, text);
};
const MODULES = 'node_modules/@react-native/metro-config/node_modules';
const METRO = `${MODULES}/metro-config/node_modules/metro`;
beforeEach(() => {
  rootDir = realpathSync(mkdtempSync(path.join(tmpdir(), 'web-app-')));
  put('package.json', '{}');
  put('node_modules/react-native/package.json', '{"version":"0.88.2"}');
  put('node_modules/@react-native/metro-config/index.js', '');
  put(
    `${MODULES}/metro-config/index.js`,
    `exports.getDefaultConfig = async (rootDir) => ({ rootDir, cacheVersion: '1' });
     exports.mergeConfig = (base, own) => ({ ...base, ...own });`,
  );
  put(
    `${METRO}/index.js`,
    `exports.runBuild = async (config, options) => {
       const { rootDir, cacheVersion, projectRoot } = config;
       require('node:fs').writeFileSync(
         options.out, JSON.stringify({ rootDir, cacheVersion, projectRoot, options }));
     };`,
  );
  put(`${METRO}/node_modules/metro-transform-worker/index.js`, '');
});

describe('building an app for the page', () => {
  it('has the app’s own Metro bundle the page’s entry, and puts it in place in one step', async () => {
    const app = webApp({ rootDir, name: 'TheApp', metro: {} });
    assert.equal(app.bundle, path.join(rootDir, 'node_modules/.cache/story-contract/web/app.js'));
    await app.build();
    const built = JSON.parse(readFileSync(app.bundle, 'utf8'));
    assert.deepEqual(
      [built.rootDir, built.cacheVersion, built.projectRoot],
      [rootDir, '1', rootDir],
    );
    assert.equal(built.options.entry, pageFile('page/entry.tsx'));
    assert.deepEqual(
      [built.options.platform, built.options.dev, built.options.minify],
      ['web', true, false],
    );
    assert.deepEqual(readdirSync(path.dirname(app.bundle)), ['app.js']);
    assert.equal(
      process.env[WORKER_ENV],
      path.join(rootDir, METRO, 'node_modules/metro-transform-worker/index.js'),
    );
  });
});

describe('the Metro configuration of the page', () => {
  type Context = { originModulePath: string; preferNativePlatform: boolean };
  type Asked = { from: string; name: string; platform: string | null; native?: boolean };
  const config = webMetroConfig(
    {
      watchFolders: ['/elsewhere'],
      transformer: { babelTransformerPath: '/svg.js' },
      serializer: { own: 1 },
      resolver: { sourceExts: ['svg'] },
    },
    { rootDir: '/repo', index: '/repo/index.js', standIns: {}, toldAndroid: [] },
  );
  const resolve = (name: string, from: string) => {
    let asked: Asked | null = null;
    const context = {
      originModulePath: from,
      preferNativePlatform: true,
      resolveRequest: (at: Context, what: string, platform: string | null) => {
        asked = {
          from: at.originModulePath,
          name: what,
          platform,
          native: at.preferNativePlatform,
        };
        return { type: 'empty' };
      },
    };
    const found = config.resolver.resolveRequest(context as never, name, 'web');
    return asked ?? found;
  };

  it('is the app’s own, for the browser', () => {
    assert.deepEqual(config.watchFolders.slice(0, 1).concat(config.watchFolders.slice(2)), [
      '/repo',
      '/elsewhere',
    ]);
    assert.deepEqual(config.transformer, {
      babelTransformerPath: '/svg.js',
      assetRegistryPath: 'react-native-web/asset-registry',
    });
    assert.equal((config.serializer as unknown as { own: number }).own, 1);
    assert.deepEqual(
      [config.serializer.getPolyfills(), config.serializer.getModulesRunBeforeMainModule()],
      [[], []],
    );
    assert.deepEqual((config.resolver as unknown as { sourceExts: string[] }).sourceExts, ['svg']);
  });

  it('puts the stand-ins in place, and looks for the rest as for no native platform', () => {
    assert.deepEqual(resolve('react-native-keychain', '/repo/app/a.ts'), {
      type: 'sourceFile',
      filePath: pageFile('phone/keychain.ts'),
    });
    const asked = { from: '/repo/app/a.ts', platform: 'web', native: false };
    assert.deepEqual(resolve('./b', '/repo/app/a.ts'), { ...asked, name: './b' });
    assert.deepEqual(resolve('react-native/Libraries/Image/AssetRegistry', '/repo/app/a.ts'), {
      ...asked,
      name: 'react-native-web/asset-registry',
    });
  });

  it('gives the page’s code the app’s React, and its own dependencies', () => {
    const from = path.join(PAGE, 'phone/fs.ts');
    const asker = (name: string) => (resolve(name, from) as unknown as Asked).from;
    assert.equal(asker('react'), '/repo/index.js');
    for (const own of ['./phone.ts', 'buffer/index.js', '@noble/hashes/sha2.js'])
      assert.equal(asker(own), from, own);
  });
});

/** A port nothing listens on. */
const free = async () => {
  const server = createServer();
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address() as AddressInfo;
  await new Promise((done) => server.close(done));
  return port;
};
const told = async (port: number) => {
  const html = await (await fetch(`http://127.0.0.1:${port}/`)).text();
  return JSON.parse(/storyPage = (.*?);\n/.exec(html)?.[1] ?? '');
};

describe('serving it', () => {
  it('tells the page about the app, and hands out its files', async () => {
    put('assets/fonts/Lato.ttf', 'font');
    put('engine/a.wasm', 'engine');
    const app = webApp({
      rootDir,
      name: 'TheApp',
      metro: {},
      index: 'index.tsx',
      setup: 'web/setup.ts',
      standIns: { wallet: 'web/wallet.ts' },
      toldAndroid: ['kit'],
      fonts: { folders: ['assets/fonts'], families: { Lato: 'Lato.ttf' }, text: ['Lato'] },
      files: { '/a.wasm': 'engine/a.wasm' },
      page: { version: '2.0.0', metroPort: 1 },
      absent: ['a'],
      answer: () => null,
      bundle: 'out/app.js',
    });
    assert.deepEqual(app.missingFonts, [
      'Roboto-Regular.ttf',
      'NotoColorEmoji.ttf',
      'NotoColorEmojiFlags.ttf',
    ]);
    const port = await free();
    const server = await app.serve({ port, backend: port });
    const { name, version, build, reactNative, metroPort } = await told(port);
    assert.deepEqual(
      [name, version, build, reactNative, metroPort],
      ['TheApp', '2.0.0', '1', '0.88.2', 1],
    );
    assert.equal(await (await fetch(`http://127.0.0.1:${port}/a.wasm`)).text(), 'engine');
    server.closeAllConnections();
    server.close();
  });

  it('needs no more than the app’s name, and says when its port is taken', async () => {
    const app = webApp({ rootDir, name: 'TheApp', metro: {} });
    const [port, backendPort] = [await free(), await free()];
    const backend = createServer((socket) => {
      socket.once('data', () => socket.end('HTTP/1.1 200 OK\r\ncontent-length: 2\r\n\r\nok'));
    }).listen(backendPort, '127.0.0.1');
    const server = await app.serve({ port, backend: backendPort });
    assert.equal((await told(port)).metroPort, port);
    const asked = await fetch(`http://127.0.0.1:${port}/graphql`, { method: 'POST', body: '{}' });
    assert.equal(await asked.text(), 'ok');
    await assert.rejects(app.serve({ port, backend: port }), { code: 'EADDRINUSE' });
    server.closeAllConnections();
    server.close();
    backend.close();
  });
});

const run = async (command: string[], env: Record<string, string> = {}) => {
  const said: string[] = [];
  const app = webApp({ rootDir, name: 'TheApp', metro: {} });
  const server = await runWebApp(app, command, { env, say: (line) => said.push(line) });
  return { said, server };
};

describe('the program an app runs it with', () => {
  it('builds', async () => {
    const { said, server } = await run(['build']);
    assert.match(said.join(), /^web build: .*app\.js in \d+\.\d s$/);
    assert.equal(server, null);
  });

  it('serves on the ports it is given, and names the fonts that are missing', async () => {
    const port = await free();
    const env = { WEB_PREVIEW_PORT: String(port), STORY_PROXY_PORT: '1' };
    const { said, server } = await run(['serve'], env);
    assert.match(said[0] ?? '', /^Roboto-Regular\.ttf is missing/);
    assert.equal(said.at(-1), `web build on http://localhost:${port}, story proxy 1`);
    server?.close();
  });

  it('says what it needs', async () => {
    await assert.rejects(run([]), /build or serve/);
    await assert.rejects(run(['serve']), /WEB_PREVIEW_PORT/);
    const env = { WEB_PREVIEW_PORT: '8083', STORY_PROXY_PORT: 'x' };
    await assert.rejects(run(['serve'], env), /STORY_PROXY_PORT/);
  });
});

describe('what the bundle takes from the package’s runtime', () => {
  it('leaves the platform in the code, with the app’s own transform worker', () => {
    put('worker.js', 'exports.getCacheKey = () => "key"; exports.transform = (...args) => args;');
    process.env[WORKER_ENV] = path.join(rootDir, 'worker.js');
    const worker = require('../../../runtime/web-worker.cjs');
    assert.equal(worker.getCacheKey(), 'key');
    const options = { dev: true, inlinePlatform: true };
    // Metro gives an asset's address after the options.
    assert.deepEqual(worker.transform({}, rootDir, 'a.png', '', options, '/assets/a.png'), [
      {},
      rootDir,
      'a.png',
      '',
      { dev: true, inlinePlatform: false },
      '/assets/a.png',
    ]);
  });

  it('has nothing for a module there is nothing for', () => {
    assert.deepEqual(require('../../../runtime/web-nothing.cjs'), {});
  });

  it('takes any report, and writes an error to the console', async (test) => {
    const reports = require('../../../runtime/web-reports.cjs');
    const said = test.mock.method(console, 'warn', () => {});
    reports.recordError(reports.getCrashlytics(), new Error('broken'));
    reports.recordError({}, 'in words');
    assert.deepEqual(
      said.mock.calls.map(({ arguments: words }) => words),
      [
        ['[web] app reported', 'broken'],
        ['[web] app reported', 'in words'],
      ],
    );
    assert.equal(reports.logEvent('opened'), undefined);
    assert.ok('logEvent' in reports);
    assert.deepEqual([reports.then, reports[Symbol.iterator]], [undefined, undefined]);
    assert.equal(await reports.checkForUnsentReports(), false);
  });
});
