import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createProviderRegistry } from './lib/provider.mjs';
import { main, USAGE } from './bin/shard-runner.mjs';

const FLOWS = [
  { path: 'custodial/home/h1.yaml', id: 'h1', namespace: 'custodial', area: 'home', group: 'g1', tags: [] },
  { path: 'non-custodial/home/h1.yaml', id: 'h1', namespace: 'non-custodial', area: 'home', group: 'g1', tags: [] },
];

describe('shard-runner CLI', () => {
  it('prints usage for help and errors on unknown commands or missing required flags', async () => {
    const out = [];
    const err = [];
    assert.equal(await main(['--help'], { stdout: (l) => out.push(l) }), 0);
    assert.equal(out[0], USAGE);

    assert.equal(await main(['bogus'], { stderr: (l) => err.push(l) }), 2);
    assert.match(err[0], /Unknown command/);

    assert.equal(await main(['plan'], { stderr: (l) => err.push(l) }), 2);
    assert.match(err[1], /--flows/);

    assert.equal(
      await main(['run', '--flows', '/tmp/x'], { discover: () => FLOWS, stderr: (l) => err.push(l) }),
      2,
    );
    assert.match(err[2], /--cmd/);
  });

  it('plans shards as JSON and runs shards through the selected provider', async () => {
    const out = [];
    const code = await main(
      ['plan', '--flows', '/tmp/x', '--by', 'namespace', '--shards', '2', '--areas', 'home'],
      { discover: () => FLOWS, stdout: (l) => out.push(l) },
    );
    assert.equal(code, 0);
    const plan = JSON.parse(out[0]);
    assert.equal(plan.totalFlows, 2);
    assert.equal(plan.shards.length, 2);

    const outRun = [];
    const registry = createProviderRegistry([
      {
        name: 'mock',
        async provision({ shardId }) {
          return { id: shardId, provider: 'mock', meta: {} };
        },
        async run(inst, shard) {
          return { shardId: shard.id, instanceId: inst.id, passed: true, exitCode: 0, stdout: '', stderr: '' };
        },
        async destroy() {},
      },
    ]);
    const runCode = await main(
      ['run', '--provider', 'mock', '--flows', '/tmp/x', '--shards', '2', '--concurrency', '2', '--cmd', 'true'],
      { discover: () => FLOWS, registry, stdout: (l) => outRun.push(l) },
    );
    assert.equal(runCode, 0);
    assert.equal(JSON.parse(outRun[0]).passed, 2);

    // Default registry + failing local command returns 1
    const failOut = [];
    const failCode = await main(
      [
        'run',
        '--provider',
        'local',
        '--flows',
        '/tmp/x',
        '--shards',
        '1',
        '--machine-type',
        'linux/amd64:4x8',
        '--duration',
        '10m',
        '--cmd',
        'exit 1',
      ],
      { discover: () => FLOWS.slice(0, 1), stdout: (l) => failOut.push(l) },
    );
    assert.equal(failCode, 1);

    // Default stdout/stderr + empty shards concurrency fallback + subprocess invocation
    const cliPath = fileURLToPath(new URL('./bin/shard-runner.mjs', import.meta.url));
    const helpOut = execFileSync(process.execPath, [cliPath, '--help'], { encoding: 'utf8' });
    assert.ok(helpOut.includes('shard-runner plan'));

    // Through a link, as node_modules/.bin installs it: it still runs.
    const linkDir = mkdtempSync(path.join(tmpdir(), 'odr-link-'));
    try {
      symlinkSync(cliPath, path.join(linkDir, 'shard-runner'));
      const linkedOut = execFileSync(process.execPath, [path.join(linkDir, 'shard-runner'), '--help'], { encoding: 'utf8' });
      assert.ok(linkedOut.includes('shard-runner plan'), 'run through a link, the program printed no usage');
    } finally {
      rmSync(linkDir, { recursive: true, force: true });
    }

    const emptyDir = mkdtempSync(path.join(tmpdir(), 'odr-cli-'));
    try {
      const emptyOut = [];
      assert.equal(
        await main(['run', '--provider', 'local', '--flows', emptyDir, '--cmd', 'true'], {
          stdout: (l) => emptyOut.push(l),
        }),
        0,
      );
    } finally {
      rmSync(emptyDir, { recursive: true, force: true });
    }
    assert.equal(await main(['--help']), 0);
    assert.equal(await main(['unknown-cmd']), 2);
  });
});
