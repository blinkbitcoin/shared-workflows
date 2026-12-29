import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { transformSync } from '@babel/core';
import { LIBRARIES_ENV, WORKER_ENV } from '../../../src/runtime/web-app-build.mts';

const require = createRequire(import.meta.url);
const rootDir = mkdtempSync(path.join(tmpdir(), 'web-worker-'));

type Args = [object, string, string, Buffer, { inlinePlatform: boolean }, ...string[]];
type Worker = { getCacheKey: () => string; transform: (...args: Args) => Args };
/** The worker as Metro's process has it, for an app whose own does nothing. */
const workerFor = (libraries: object): Worker => {
  const own = path.join(rootDir, 'worker.js');
  writeFileSync(own, 'exports.getCacheKey = () => "key"; exports.transform = (...args) => args;');
  process.env[WORKER_ENV] = own;
  process.env[LIBRARIES_ENV] = JSON.stringify(libraries);
  const file = require.resolve('../../../runtime/web-worker.cjs');
  delete require.cache[file];
  return require(file);
};
const options = { inlinePlatform: true };

const made = (file: string, code: string, libraries: object = {}) =>
  String(workerFor(libraries).transform({}, rootDir, file, Buffer.from(code), options)[3]);

const strictLibrary = (library: string, exports: object) => ({ library, ...exports });

const ask = (name: string) => (name === 'story-contract:strict' ? { strictLibrary } : null);

describe('what the bundle takes from the package’s runtime', () => {
  it('leaves the platform in the code, with the app’s own transform worker', () => {
    const code = Buffer.from('');
    const given: Args = [{}, rootDir, 'a.png', code, options, '/assets/a.png'];
    assert.deepEqual(workerFor({}).transform(...given), [
      {},
      rootDir,
      'a.png',
      code,
      { inlinePlatform: false },
      '/assets/a.png',
    ]);
  });

  it('is told apart in Metro’s cache from the app’s own, and by the stand-ins there are', () => {
    const keys = [workerFor({}), workerFor({}), workerFor({ '/a.js': 'a' })].map((worker) =>
      worker.getCacheKey(),
    );
    assert.match(keys[0] ?? '', /^key-./);
    assert.equal(keys[0], keys[1]);
    assert.notEqual(keys[0], keys[2]);
  });

  it('names a file of React Native’s own instead of bundling it', () => {
    const store = 'node_modules/.pnpm/react-native@0.88.2_a/node_modules/react-native';
    const files: [file: string, name: string][] = [
      [`${store}/Libraries/Utilities/Platform.android.js`, 'Libraries/Utilities/Platform'],
      ['../node_modules/react-native/src/setup-env.js', 'src/setup-env'],
    ];
    for (const [file, name] of files)
      assert.equal(
        made(file, 'own();'),
        `module.exports = require('story-contract:strict').unknownModule("react-native/${name}");`,
      );
    for (const file of [
      'node_modules/react-native/package.json',
      'node_modules/react-native/node_modules/a/index.js',
      'node_modules/react-native-svg/index.js',
      'src/react-native/a.js',
    ])
      assert.equal(made(file, 'own();'), 'own();', file);
  });

  it('makes a stand-in fail by name on what it does not have, once the app’s Babel is done', () => {
    const file = path.join(rootDir, 'stand-in.js');
    const source = 'export const known = 1;\nexport default { inside: 2 }; // the end';
    const code = made('stand-in.js', source, { [file]: 'a-library' });
    const { code: built } = transformSync(code, {
      configFile: false,
      babelrc: false,
      presets: ['module:@react-native/babel-preset'],
      filename: file,
    }) as { code: string };
    const module = { exports: {} as Record<string, unknown> };
    new Function('module', 'exports', 'require', built)(module, module.exports, ask);
    const { library, known, default: main } = module.exports;
    assert.deepEqual([library, known, main], ['a-library', 1, { inside: 2 }]);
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
