// lib/provider.mjs: the provider registry and defaultExec.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createProviderRegistry, defaultExec } from './lib/provider.mjs';

describe('provider registry & defaultExec', () => {
  it('registers, lists, gets, and throws for unknown providers', () => {
    const empty = createProviderRegistry();
    assert.deepEqual(empty.list(), []);
    assert.throws(() => empty.get('missing'), /\(none\)/);

    const reg = createProviderRegistry([{ name: 'beta' }]);
    reg.register({ name: 'alpha' });
    assert.deepEqual(reg.list(), ['alpha', 'beta']);
    assert.equal(reg.get('alpha').name, 'alpha');
    assert.throws(() => reg.get('gamma'), /alpha, beta/);
  });

  it('defaultExec returns exit code 0 on success and non-zero on failure', async () => {
    const ok = await defaultExec(process.execPath, ['-e', 'process.stdout.write("hi")']);
    assert.equal(ok.code, 0);
    assert.equal(ok.stdout, 'hi');

    const fail = await defaultExec(process.execPath, ['-e', 'process.exit(3)']);
    assert.equal(fail.code, 3);

    const missing = await defaultExec('definitely-not-a-real-binary-xyz', []);
    assert.equal(missing.code, 1);
  });
});
