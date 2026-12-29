import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createProviderRegistry, defaultExec, shardResult } from '../../src/provider.mts';
import { execResult, fakeProvider, instanceOf, shardOf } from '../support.mts';

describe('createProviderRegistry', () => {
  it('registers, lists and gets providers by name', () => {
    const registry = createProviderRegistry([fakeProvider({ name: 'beta' })]);
    const alpha = fakeProvider({ name: 'alpha' });
    registry.register(alpha);
    assert.deepEqual(registry.list(), ['alpha', 'beta']);
    assert.equal(registry.get('alpha'), alpha);
  });

  it('throws for an unknown provider, naming the known ones', () => {
    const empty = createProviderRegistry();
    assert.deepEqual(empty.list(), []);
    assert.throws(() => empty.get('missing'), /"missing"\. Available: \(none\)$/);
    const registry = createProviderRegistry(['b', 'a'].map((name) => fakeProvider({ name })));
    assert.throws(() => registry.get('c'), /Unknown runner provider "c"\. Available: a, b$/);
  });
});

const node = (script: string, env?: Record<string, string>) =>
  defaultExec(process.execPath, ['-e', script], env && { env });

describe('defaultExec', () => {
  it('gives what a command printed, as text, with the options it was called with', async () => {
    assert.deepEqual(await node('process.stdout.write("hi")'), execResult({ stdout: 'hi' }));
    const told = await node('process.stdout.write(process.env.TOLD)', { TOLD: 'through env' });
    assert.equal(told.stdout, 'through env');
  });

  it('gives the exit code and the output of a command that failed', async () => {
    const failed = await node('console.log("out"); console.error("why"); process.exitCode = 3');
    assert.deepEqual(failed, { code: 3, stdout: 'out\n', stderr: 'why\n' });
  });

  it('gives 1 and the reason when the command cannot be started', async () => {
    const missing = await defaultExec('definitely-not-a-real-binary-xyz', []);
    assert.equal(missing.code, 1);
    assert.equal(missing.stdout, '');
    assert.match(missing.stderr, /ENOENT/);
  });
});

const resultOf = (code: number) =>
  shardResult(instanceOf('i1'), shardOf(0), execResult({ code, stdout: 'o', stderr: 'e' }));

describe('shardResult', () => {
  it('passes on exit code 0 only', () => {
    const rest = { shardId: 'shard-1', instanceId: 'i1', stdout: 'o', stderr: 'e' };
    assert.deepEqual(resultOf(0), { ...rest, passed: true, exitCode: 0 });
    assert.deepEqual(resultOf(2), { ...rest, passed: false, exitCode: 2 });
  });
});
