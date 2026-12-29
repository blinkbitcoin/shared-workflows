import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

/*
 * The package as an app has it: packed, unpacked under node_modules, its programs started
 * through the links a package manager puts in node_modules/.bin, its modules loaded and
 * type-checked by the names package.json exports.
 */
const run = promisify(execFile);
const PACKAGE = fileURLToPath(new URL('../..', import.meta.url));
const NAME = '@blinkbitcoin/app-tooling';

interface Outcome {
  code?: number | string;
  stdout: string;
  stderr: string;
}

interface Manifest {
  bin: Record<string, string>;
  exports: Record<string, string | { types: string; default: string }>;
}

/** Start a program and give its outcome, a failure's too. */
const outcome = (file: string, args: string[], cwd: string): Promise<Outcome> =>
  run(file, args, { cwd }).catch((error: Outcome) => error);

describe('the installed package', async () => {
  const app = await mkdtemp(path.join(tmpdir(), 'app-tooling-app-'));
  after(() => rm(app, { recursive: true, force: true }));
  const installed = path.join(app, 'node_modules', NAME);
  const bin = path.join(app, 'node_modules/.bin');
  await Promise.all([installed, bin].map((directory) => mkdir(directory, { recursive: true })));
  await run('npm', ['pack', '--silent', '--pack-destination', app], { cwd: PACKAGE });
  await run('sh', ['-c', 'tar -xzf *.tgz --strip-components 1 -C "$1"', 'sh', installed], { cwd: app });
  // The part of its optional peers the package's types name, which an app has installed itself.
  const peers = {
    'jest/package.json': '{ "types": "index.d.ts" }',
    '@playwright/test/package.json': '{ "types": "index.d.ts" }',
    'jest/index.d.ts': 'export interface Config { testMatch?: string[] }\n',
    '@types/jest/index.d.ts':
      'declare namespace jest { interface Mock<T = any, Y extends any[] = any> { (...args: Y): T } }\n',
    '@playwright/test/index.d.ts': 'export interface PlaywrightTestConfig { testDir?: string }\n',
  };
  for (const [file, text] of Object.entries(peers)) {
    await mkdir(path.join(app, 'node_modules', path.dirname(file)), { recursive: true });
    await writeFile(path.join(app, 'node_modules', file), text);
  }
  const manifest: Manifest = JSON.parse(await readFile(path.join(installed, 'package.json'), 'utf8'));
  const programs = Object.entries(manifest.bin);
  await Promise.all(programs.map(([name, file]) => symlink(path.join(installed, file), path.join(bin, name))));
  const modules = Object.entries(manifest.exports).flatMap(([name, target]) => {
    const file = typeof target === 'string' ? target : target.default;
    return /\.[cm]js$/.test(file) ? [name.replace('.', NAME)] : [];
  });

  it('has programs that each say how they are used', async () => {
    const outcomes = await Promise.all(
      programs.map(async ([name]) => ({ name, ...(await outcome(path.join(bin, name), ['--help'], app)) })),
    );
    for (const { name, code, stdout, stderr } of outcomes) {
      assert.equal(code, undefined, `${name} --help exited ${code}: ${stderr}`);
      assert.match(stdout, new RegExp(name), `${name} --help does not name the program`);
    }
  });

  it('has modules an app can load by each of their names', async () => {
    const loaded = await Promise.all(
      modules.map(async (name) => {
        const script = `globalThis.jest = new Proxy({}, { get: () => () => ({}) });
globalThis.beforeEach = globalThis.afterEach = () => {};
console.log(Object.keys(await import('${name}')).length > 0)`;
        return { name, ...(await outcome(process.execPath, ['--input-type=module', '-e', script], app)) };
      }),
    );
    for (const { name, stdout, stderr } of loaded) assert.equal(stdout, 'true\n', `${name}: ${stderr}`);
  });

  it('gives an app the types of every module that has any', async () => {
    const typed = Object.entries(manifest.exports).flatMap(([name, target]) =>
      typeof target === 'string' ? [] : [name.replace('.', NAME)],
    );
    const source = `${typed.map((name, index) => `import * as module${index} from '${name}';`).join('\n')}
import { webResolveRequest, withSharedMetroConfig } from '${NAME}/expo/metro';
import { withPlatformVersions } from '${NAME}/expo/platform-versions';
import commitlint from '${NAME}/presets/commitlint';
import { createOxlintConfig, type OxlintPresetConfig } from '${NAME}/presets/oxlint';
import { BASE_DEFAULT, BASE_VAR, resolvePorts, type Ports } from '${NAME}/ports';
export const ports: Ports = resolvePorts({});
export const names = [${typed.map((_, index) => `Object.keys(module${index})`).join(', ')}];
export const metro = withSharedMetroConfig({
  projectRoot: '/app',
  resolver: { assetExts: ['png'], resolveRequest: (context, name, platform) => context.resolveRequest(context, name, platform) },
});
export const configuration = withPlatformVersions({ name: 'app', slug: 'app' });
export const resolver = webResolveRequest((context: object, name: string, platform: string) => name + platform);
export const rules: Record<string, unknown> = commitlint;
const oxlint = createOxlintConfig();
export const more: OxlintPresetConfig = { ...oxlint, plugins: [...oxlint.plugins, 'unicorn'] };
export const moved = BASE_DEFAULT !== 8081 || BASE_VAR === 'PORT_BASE';
// @ts-expect-error: not a configuration
withPlatformVersions(1);
`;
    await writeFile(path.join(app, 'app.mts'), source);
    const compiler = path.dirname(fileURLToPath(import.meta.resolve('typescript/package.json')));
    const strict = ['--strict', '--noEmit', '--module', 'nodenext', '--types', '', 'app.mts'];
    const { stdout } = await outcome(process.execPath, [path.join(compiler, 'bin/tsc'), ...strict], app);
    assert.equal(stdout, '');
  });
});
