import assert from 'node:assert/strict';
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { type Dependencies, runCli, USAGE } from '../../src/cli/run.mts';
import { createProviderRegistry, type RunnerProvider } from '../../src/provider.mts';
import { fakeProvider, flowAt } from '../support.mts';

const FLOWS = [flowAt('custodial/home/h1.yaml'), flowAt('non-custodial/home/h1.yaml')];

/** Runs the program over FLOWS; what it exited with and printed. */
const cli = async (argv: readonly string[], deps: Dependencies = {}) => {
  const out: string[] = [];
  const err: string[] = [];
  const code = await runCli(argv, {
    discover: () => FLOWS,
    stdout: (line) => out.push(line),
    stderr: (line) => err.push(line),
    ...deps,
  });
  return { code, out, err };
};

/** What `plan` prints for the shard at INDEX, holding the one flow of SLICE. */
const planned = (index: number, slice: string) => ({
  id: `shard-${index + 1}`,
  index,
  slices: [slice],
  flowCount: 1,
  flows: [`${slice}/h1.yaml`],
});

/** The slices of each shard `plan` makes with OPTIONS. */
const slicesFor = async (...options: string[]): Promise<string[][]> => {
  const { out } = await cli(['plan', '--flows', 'flows', ...options]);
  return JSON.parse(out.join('')).shards.map((shard: { slices: string[] }) => shard.slices);
};

const mock = (given: Partial<RunnerProvider> = {}) =>
  createProviderRegistry([fakeProvider({ name: 'mock', ...given })]);

const RUN = ['run', '--provider', 'mock', '--flows', 'flows', '--cmd', 'true'];

describe('shard-runner', () => {
  it('prints its usage when asked, and when given nothing', async () => {
    for (const argv of [[], [''], ['--help'], ['-h']]) {
      assert.deepEqual(await cli(argv), { code: 0, out: [USAGE], err: [] });
    }
  });

  it('refuses an unknown command and a missing option, with exit code 2', async () => {
    const unknown = `Unknown command "bogus".\n${USAGE}`;
    assert.deepEqual(await cli(['bogus']), { code: 2, out: [], err: [unknown] });
    const flows = 'Missing required option: --flows <dir>';
    assert.deepEqual(await cli(['plan']), { code: 2, out: [], err: [flows] });
    const command = 'Missing required option: --cmd <shell-cmd>';
    const withoutCommand = await cli(['run', '--flows', 'flows']);
    assert.deepEqual(withoutCommand, { code: 2, out: [], err: [command] });
  });

  it('plans the flows of the directory it was given, as JSON', async () => {
    const asked: string[] = [];
    const discover = (directory: string) => {
      asked.push(directory);
      return FLOWS;
    };
    const { code, out } = await cli(['plan', '--flows', 'some/flows', '--shards', '2'], {
      discover,
    });
    assert.equal(code, 0);
    assert.deepEqual(asked, ['some/flows']);
    assert.deepEqual(JSON.parse(out.join('')), {
      by: 'family',
      totalFlows: 2,
      shards: [planned(0, 'custodial/home'), planned(1, 'non-custodial/home')],
    });
  });

  it('plans by the dimension and the filters it was given, and refuses an unknown dimension', async () => {
    assert.deepEqual(await slicesFor('--by', 'namespace'), [['custodial'], ['non-custodial']]);
    assert.deepEqual(await slicesFor('--by', 'area'), [['home']]);
    assert.deepEqual(await slicesFor('--namespaces', ' custodial ,,'), [['custodial/home']]);
    assert.deepEqual(await slicesFor('--areas', 'send'), []);
    assert.deepEqual(await slicesFor('--groups', 'g2'), []);
    assert.deepEqual(await slicesFor('--ids', 'h2'), []);
    await assert.rejects(slicesFor('--by', 'path'), /Unsupported slice dimension "path"/);
  });

  it('runs the command on every shard through the provider it was told to use', async () => {
    const commands: string[] = [];
    const base = fakeProvider();
    const registry = mock({
      run: (instance, shard, command) => {
        commands.push(command);
        return base.run(instance, shard, command);
      },
    });
    const { code, out } = await cli([...RUN, '--concurrency', '1'], { registry });
    assert.equal(code, 0);
    assert.deepEqual(commands, ['true', 'true']);
    const { provider, totalShards, passed } = JSON.parse(out.join(''));
    assert.deepEqual(
      { provider, totalShards, passed },
      { provider: 'mock', totalShards: 2, passed: 2 },
    );
    await assert.rejects(cli([...RUN, '--concurrency', '0'], { registry }), /concurrency must be/);
  });

  it('exits 1 when a shard fails, and when a machine could not be destroyed', async () => {
    const failing = mock({ run: () => Promise.reject(new Error('red')) });
    assert.equal((await cli(RUN, { registry: failing })).code, 1);
    const leaking = mock({ destroy: () => Promise.reject(new Error('still there')) });
    assert.equal((await cli(RUN, { registry: leaking })).code, 1);
  });

  it('has the local provider, with its devices, unless told', async () => {
    const command = ['run', '--flows', 'flows', '--shards', '1', '--devices', 'emulator-5554'];
    const { code, out } = await cli([...command, '--cmd', 'echo "on $ANDROID_SERIAL"; exit 3']);
    assert.equal(code, 1);
    const [result] = JSON.parse(out.join('')).results;
    assert.equal(result.exitCode, 3);
    assert.match(result.stdout, /^on emulator-5554$/m);
  });

  it('has the Namespace provider, and tells it the machine and how long it may live', async (context) => {
    const directory = await mkdtemp(path.join(tmpdir(), 'shard-runner-nsc-'));
    const { PATH } = process.env;
    context.after(async () => {
      process.env.PATH = PATH;
      await rm(directory, { recursive: true, force: true });
    });
    const calls = path.join(directory, 'calls');
    // ssh as the real one does it: the arguments joined, for a shell to read again.
    const nsc = `#!/bin/sh
echo "$*" >> '${calls}'
case "$1" in
create) echo '{"instance_id":"inst-1"}' ;;
ssh) shift 3; sh -c "$*" ;;
esac
`;
    await writeFile(path.join(directory, 'nsc'), nsc);
    await chmod(path.join(directory, 'nsc'), 0o755);
    process.env.PATH = `${directory}${path.delimiter}${PATH}`;

    const command = ['run', '--provider', 'namespace', '--flows', 'flows', '--shards', '1'];
    const machine = ['--machine-type', 'linux/amd64:4x8', '--duration', '10m'];
    const show = 'cd / && echo "ran $SHARD_FLOWS"';
    const { code, out } = await cli([...command, ...machine, '--cmd', show]);
    assert.equal(code, 0);
    const [result] = JSON.parse(out.join('')).results;
    assert.equal(result.stdout, 'ran custodial/home/h1.yaml non-custodial/home/h1.yaml\n');
    const [create, ssh, destroy] = (await readFile(calls, 'utf8')).split('\n');
    assert.match(create ?? '', /^create --machine_type linux\/amd64:4x8 --duration 10m /);
    assert.match(ssh ?? '', /^ssh inst-1 -- bash -lc /);
    assert.equal(destroy, 'destroy inst-1');
  });

  it('writes to the terminal unless told', async (context) => {
    const stdout = context.mock.method(process.stdout, 'write', () => true);
    const stderr = context.mock.method(process.stderr, 'write', () => true);
    const codes = [await runCli(['--help']), await runCli(['bogus'])];
    const [help, error] = [stdout, stderr].map((write) => write.mock.calls[0]?.arguments[0]);
    context.mock.restoreAll();
    assert.deepEqual(codes, [0, 2]);
    assert.equal(help, `${USAGE}\n`);
    assert.equal(error, `Unknown command "bogus".\n${USAGE}\n`);
  });
});
