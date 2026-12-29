import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { defaultExec, type ExecFn, type ExecResult } from '../../src/provider.mts';
import {
  createNamespaceProvider,
  type NamespaceProviderOptions,
} from '../../src/providers/namespace.mts';
import { execResult, instanceOf, shardOf } from '../support.mts';

const SPEC = { shardId: 'shard-1', index: 0 };
const SHARD = shardOf(0, ['custodial/home/home-001.yaml', 'custodial/home/home-002.yaml']);

/** A provider whose every `nsc` call gives RESULT, and the calls it made. */
const answering = (result: Partial<ExecResult>, options: NamespaceProviderOptions = {}) => {
  const calls: [string, ...string[]][] = [];
  const provider = createNamespaceProvider({
    ...options,
    exec: async (bin, args) => {
      calls.push([bin, ...args]);
      return execResult(result);
    },
  });
  return { provider, calls };
};

/** The arguments `nsc create` gets for those settings. */
const created = (machine: string, duration: string, purpose: string) =>
  `create --machine_type ${machine} --duration ${duration} --purpose ${purpose} --output json`;

/**
 * `nsc ssh <id> -- <args>` as the real one does it: the arguments joined by spaces, for a shell
 * on the machine to read again.
 */
const remoteShell: ExecFn = (_bin, args) =>
  defaultExec('sh', ['-c', args.slice(args.indexOf('--') + 1).join(' ')]);

describe('createNamespaceProvider', () => {
  it('creates a machine, with its own settings, those given or those of the shard', async () => {
    const stdout = '{"instance_id":"inst-42"}';
    const usual = answering({ stdout });
    assert.deepEqual(await usual.provider.provision(SPEC), {
      id: 'inst-42',
      provider: 'namespace',
      meta: { purpose: 'e2e-shard-shard-1' },
    });
    const machine = 'linux/amd64:8x16';
    assert.equal(usual.calls[0]?.join(' '), `nsc ${created(machine, '60m', 'e2e-shard-shard-1')}`);

    const given = answering(
      { stdout },
      {
        bin: 'n',
        machineType: 'm',
        duration: '5m',
        purposePrefix: 'p',
        createArgs: ['--tag', 'ci'],
      },
    );
    await given.provider.provision(SPEC);
    await given.provider.provision({ ...SPEC, machineType: 'big', duration: '9m' });
    assert.deepEqual(
      given.calls.map((call) => call.join(' ')),
      [
        `n ${created('m', '5m', 'p-shard-1')} --tag ci`,
        `n ${created('big', '9m', 'p-shard-1')} --tag ci`,
      ],
    );
  });

  it('finds the instance id under each name nsc has for it', async () => {
    for (const name of ['instance_id', 'instanceId', 'id']) {
      const { provider } = answering({ stdout: JSON.stringify({ [name]: 7 }) });
      assert.equal((await provider.provision(SPEC)).id, '7');
    }
  });

  it('runs the command over nsc ssh, in a login shell of the machine', async () => {
    const { provider, calls } = answering({ stdout: 'green' });
    const result = await provider.run(instanceOf('inst-42'), SHARD, 'pnpm stories:run');
    assert.equal(result.passed, true);
    assert.equal(result.stdout, 'green');
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0]?.slice(0, 6), ['nsc', 'ssh', 'inst-42', '--', 'bash', '-lc']);
  });

  it('gives every part of the command the shard, and passes on how it ended', async () => {
    const provider = createNamespaceProvider({ exec: remoteShell });
    const variables = '$SHARD_ID|$SHARD_INDEX|$SHARD_SLICES|$SHARD_FLOWS';
    const flows = 'custodial/home/home-001.yaml custodial/home/home-002.yaml';
    const expected = `shard-1|0|custodial/home|${flows}\n`;
    const show = `sh -c 'echo "${variables}"'`;
    for (const command of [show, `cd / && ${show}`, `true; ${show}`]) {
      const result = await provider.run(instanceOf('i1'), SHARD, command);
      assert.equal(result.stdout, expected, command);
      assert.equal(result.passed, true, command);
    }
    for (const command of ['exit 9', 'true && exit 9']) {
      const result = await provider.run(instanceOf('i1'), SHARD, command);
      assert.equal(result.exitCode, 9, command);
      assert.equal(result.passed, false, command);
    }
  });

  it('hands over a flow path as it is, whatever characters it has', async () => {
    const provider = createNamespaceProvider({ exec: remoteShell });
    const odd = `custodial/home/it's "$HOME" \`id\`.yaml`;
    const result = await provider.run(
      instanceOf('i1'),
      shardOf(0, [odd]),
      `printf '%s' "$SHARD_FLOWS"`,
    );
    assert.equal(result.stdout, odd);
  });

  it('destroys the machine', async () => {
    const { provider, calls } = answering({});
    await provider.destroy(instanceOf('inst-42'));
    assert.deepEqual(calls, [['nsc', 'destroy', 'inst-42']]);
  });

  it('fails with what nsc said, from its error output first', async () => {
    const failures: [Partial<ExecResult>, RegExp][] = [
      [
        { code: 1, stdout: 'x', stderr: 'quota exceeded\n' },
        /nsc create failed \(1\): quota exceeded$/,
      ],
      [{ code: 2, stdout: 'bad\n' }, /nsc create failed \(2\): bad$/],
      [{ stdout: 'not json\n' }, /nsc create returned invalid JSON: not json$/],
      [{ stdout: '{}' }, /nsc create JSON missing instance_id: \{\}$/],
    ];
    for (const [result, message] of failures) {
      await assert.rejects(answering(result).provider.provision(SPEC), message);
    }
    const { provider } = answering({ code: 1, stderr: 'not found' });
    await assert.rejects(
      provider.destroy(instanceOf('i1')),
      /nsc destroy i1 failed \(1\): not found$/,
    );
  });

  it('without an exec runs the real binary, and a missing one fails provision naming nsc create', async () => {
    const provider = createNamespaceProvider({ bin: 'shard-runner-test-no-such-nsc' });
    await assert.rejects(provider.provision(SPEC), /^Error: nsc create failed \(1\).*ENOENT/);
  });
});
