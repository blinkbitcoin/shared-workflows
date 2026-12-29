import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

/*
 * The package as an app has it: packed, unpacked under node_modules, its program started
 * through the link a package manager puts in node_modules/.bin.
 */
const run = promisify(execFile);
const PACKAGE = fileURLToPath(new URL('../..', import.meta.url));

describe('the installed package', async () => {
  const app = await mkdtemp(path.join(tmpdir(), 'shard-runner-app-'));
  after(() => rm(app, { recursive: true, force: true }));
  const installed = path.join(app, 'node_modules/@blinkbitcoin/shard-runner');
  const bin = path.join(app, 'node_modules/.bin');
  await Promise.all([installed, bin].map((directory) => mkdir(directory, { recursive: true })));
  await run('npm', ['pack', '--silent', '--pack-destination', app], { cwd: PACKAGE });
  await run('sh', ['-c', 'tar -xzf *.tgz --strip-components 1 -C "$1"', 'sh', installed], {
    cwd: app,
  });
  await symlink('../@blinkbitcoin/shard-runner/dist/cli/main.mjs', path.join(bin, 'shard-runner'));
  await mkdir(path.join(app, 'flows/custodial/home'), { recursive: true });
  await writeFile(path.join(app, 'flows/custodial/home/home-001--open.yaml'), 'appId: a\n---\n');

  const shardRunner = (...args: string[]) =>
    run(path.join(bin, 'shard-runner'), args, { cwd: app }).catch((error) => error);

  it('plans, runs and passes on the exit code', async () => {
    const plan = await shardRunner('plan', '--flows', 'flows');
    assert.deepEqual(JSON.parse(plan.stdout).shards[0].flows, [
      'custodial/home/home-001--open.yaml',
    ]);
    const green = await shardRunner('run', '--flows', 'flows', '--cmd', 'echo "ran $SHARD_FLOWS"');
    assert.match(green.stdout, /ran custodial\/home\/home-001--open\.yaml/);
    const red = await shardRunner('run', '--flows', 'flows', '--cmd', 'exit 1');
    assert.equal(red.code, 1);
    assert.equal(JSON.parse(red.stdout).failed, 1);
    assert.equal((await shardRunner('bogus')).code, 2);
  });

  it('can be imported by each of its names', async () => {
    const names = ['', '/sharding', '/orchestrator', '/providers/namespace', '/providers/local'];
    const script = names
      .map(
        (name) =>
          `console.log(Object.keys(await import('@blinkbitcoin/shard-runner${name}')).length)`,
      )
      .join(';');
    const { stdout } = await run(process.execPath, ['--input-type=module', '-e', script], {
      cwd: app,
    });
    assert.deepEqual(stdout.trim().split('\n'), ['10', '5', '1', '1', '1']);
  });

  it('gives an app its types, those of a provider of its own included', async () => {
    const source = `import {
  createProviderRegistry, planShards, runShards, type RunnerProvider, type Shard,
} from '@blinkbitcoin/shard-runner';
import type { ExecFn, RunSummary } from '@blinkbitcoin/shard-runner/orchestrator';
const own: RunnerProvider = {
  name: 'own',
  provision: async ({ shardId }) => ({ id: shardId, provider: 'own', meta: {} }),
  run: async (instance, shard) => ({
    shardId: shard.id, instanceId: instance.id, passed: true, exitCode: 0, stdout: '', stderr: '',
  }),
  destroy: async () => {},
};
const shards: Shard[] = planShards([], { by: 'area' });
export const summary: Promise<RunSummary> = runShards({
  shards, provider: createProviderRegistry([own]).get('own'), command: 'true',
});
export const exec: ExecFn = async () => ({ code: 0, stdout: '', stderr: '' });
// @ts-expect-error: not a dimension
planShards([], { by: 'path' });
`;
    await writeFile(path.join(app, 'app.mts'), source);
    const compiler = path.dirname(fileURLToPath(import.meta.resolve('typescript/package.json')));
    const strict = ['--strict', '--noEmit', '--module', 'nodenext', '--types', '', 'app.mts'];
    const { stdout } = await run(process.execPath, [path.join(compiler, 'bin/tsc'), ...strict], {
      cwd: app,
    }).catch((error) => error);
    assert.equal(stdout, '');
  });
});
