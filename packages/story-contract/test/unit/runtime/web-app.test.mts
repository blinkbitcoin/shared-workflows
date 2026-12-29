import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import type { AddressInfo } from 'node:net';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { beforeEach, describe, it } from 'node:test';
import { runWebApp, webApp } from '../../../src/runtime/web-app.mts';
import { LIBRARIES_ENV, WORKER_ENV, webMetroConfig } from '../../../src/runtime/web-app-build.mts';
import { NEEDS } from '../../../src/runtime/web-app-needs.mts';
import { LIBRARIES, PAGE, pageFile } from '../../../src/runtime/web-app-stand-ins.mts';

/** An app with a Metro that writes down what it was asked to build. */
let rootDir: string;
const put = (file: string, text: string) => {
  const at = path.join(rootDir, file);
  mkdirSync(path.dirname(at), { recursive: true });
  writeFileSync(at, text);
};
const MODULES = 'node_modules/@react-native/metro-config/node_modules';
const BUNDLE = 'node_modules/.cache/story-contract/web/app.js';
const METRO = `${MODULES}/metro-config/node_modules/metro`;
beforeEach(() => {
  rootDir = realpathSync(mkdtempSync(path.join(tmpdir(), 'web-app-')));
  put('package.json', '{}');
  for (const [name, version] of Object.entries({ ...NEEDS, 'react-native': '0.88.2' }))
    put(`node_modules/${name}/package.json`, JSON.stringify({ version }));
  put('node_modules/@react-native/metro-config/index.js', '');
  put(
    `${MODULES}/metro-config/index.js`,
    `exports.getDefaultConfig = async (rootDir) => ({ rootDir, cacheVersion: '1' });
     exports.mergeConfig = (base, own) => ({ ...base, ...own });`,
  );
  put(
    `${METRO}/index.js`,
    `exports.runBuild = async (config, options) => {
       const { rootDir, cacheVersion, projectRoot, resolver } = config;
       const app = { originModulePath: projectRoot + '/src/home.ts' };
       const { filePath } = resolver.resolveRequest(app, 'react-native', 'web');
       require('node:fs').writeFileSync(
         options.out, JSON.stringify({ rootDir, cacheVersion, projectRoot, filePath, options }));
     };`,
  );
  put(`${METRO}/node_modules/metro-transform-worker/index.js`, '');
});

describe('building an app for the page', () => {
  it('has the app’s own Metro bundle the page’s entry, and puts it in place in one step', async () => {
    const app = webApp({ rootDir, name: 'TheApp', metro: {} });
    assert.equal(app.bundle, path.join(rootDir, BUNDLE));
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
    assert.deepEqual(
      new Map(Object.entries(JSON.parse(process.env[LIBRARIES_ENV] ?? ''))),
      new Map(LIBRARIES),
    );
  });

  it('knows the app’s own code however its root directory is written', async () => {
    const link = `${rootDir}-link`;
    symlinkSync(rootDir, link);
    for (const written of [`${rootDir}/`, path.relative(process.cwd(), rootDir), link]) {
      const app = webApp({ rootDir: written, name: 'TheApp', metro: {} });
      await app.build();
      const built = JSON.parse(readFileSync(app.bundle, 'utf8'));
      assert.deepEqual(
        [built.projectRoot, built.filePath],
        [rootDir, pageFile('page/react-native.app.ts')],
        written,
      );
    }
    assert.throws(() => webApp({ rootDir: '/no/such/app', name: 'TheApp', metro: {} }), {
      message: 'rootDir is no directory: /no/such/app',
    });
  });

  it('stops before it starts when the app lacks what it needs', async () => {
    put('node_modules/react-dom/package.json', '{"version":"18.3.1"}');
    const app = webApp({ rootDir, name: 'TheApp', metro: {} });
    await assert.rejects(app.build(), /react-dom 19\.0 or newer \(18\.3\.1 is installed\)/);
    assert.equal(existsSync(app.bundle), false);
  });
});

/** An app's resolver, with one redirect of its own. */
type Own = (context: { resolveRequest: Own }, name: string, platform: string) => object;
const redirects: Own = (context, name, platform) =>
  name === 'crypto'
    ? { type: 'sourceFile', filePath: '/repo/web/crypto.ts' }
    : context.resolveRequest(context, name, platform);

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

  it('asks the app’s own resolver after the stand-ins, with Metro’s behind it', () => {
    const { resolver } = webMetroConfig(
      { resolver: { resolveRequest: redirects } },
      { rootDir: '/repo', index: '/repo/index.js', standIns: {}, toldAndroid: [] },
    );
    const context = {
      originModulePath: '/repo/app/a.ts',
      resolveRequest: (_context: object, name: string) => ({ type: 'metro', filePath: name }),
    };
    const found = (name: string) => resolver.resolveRequest(context as never, name, 'web').filePath;
    assert.deepEqual(['crypto', './b', 'react-native-config'].map(found), [
      '/repo/web/crypto.ts',
      './b',
      pageFile('phone/config.ts'),
    ]);
  });

  it('finds a file of React Native’s own as Android has it, for the worker to put aside', () => {
    assert.deepEqual(resolve('react-native/Libraries/Utilities/Platform', '/repo/app/a.ts'), {
      from: '/repo/app/a.ts',
      name: 'react-native/Libraries/Utilities/Platform',
      platform: 'android',
      native: true,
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

/** What an app with this Metro configuration gets for two kinds of asset. */
const statuses = async (metro: object) => {
  const port = await free();
  const server = await webApp({ rootDir, name: 'TheApp', metro }).serve({ port, backend: 1 });
  const status = async (file: string) =>
    (await fetch(`http://127.0.0.1:${port}/assets/${file}`)).status;
  const got = [await status('a.db'), await status('a.png')];
  server.closeAllConnections();
  server.close();
  return got;
};

describe('serving it', () => {
  it('fails by name before there is a build', async () => {
    const app = webApp({ rootDir, name: 'TheApp', metro: {} });
    await assert.rejects(app.serve({ port: await free(), backend: 1 }), {
      code: 'config',
      message: `there is no web build at ${app.bundle}: build it first`,
    });
  });

  it('hands out the kinds of asset the app’s Metro has, or Metro’s own', async () => {
    put('a.db', '');
    put('a.png', '');
    put(BUNDLE, '');
    assert.deepEqual(await statuses({}), [404, 200]);
    assert.deepEqual(await statuses({ resolver: { assetExts: ['db'] } }), [200, 404]);
  });

  it('tells the page about the app, and hands out its files', async () => {
    put('assets/fonts/Lato.ttf', 'font');
    put('engine/a.wasm', 'engine');
    put('out/app.js', '');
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
    put(BUNDLE, '');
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
    put(BUNDLE, '');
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
    for (const port of ['x', '', '0', '65536', '80.5', '1e3']) {
      const env = { WEB_PREVIEW_PORT: '8083', STORY_PROXY_PORT: port };
      await assert.rejects(run(['serve'], env), /a port in STORY_PROXY_PORT/, `"${port}"`);
    }
  });
});
