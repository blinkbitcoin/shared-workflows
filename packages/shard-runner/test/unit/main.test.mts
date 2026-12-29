import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { USAGE } from '../../src/cli/run.mts';

describe('main', () => {
  it('runs the CLI on the process arguments and sets the exit code', async (context) => {
    const { argv, exitCode } = process;
    const write = context.mock.method(process.stdout, 'write', () => true);
    process.argv = [argv[0] ?? 'node', 'shard-runner', '--help'];
    try {
      await import('../../src/cli/main.mts');
      assert.equal(process.exitCode, 0);
    } finally {
      process.argv = argv;
      process.exitCode = exitCode;
      write.mock.restore();
    }
    assert.deepEqual(
      write.mock.calls.map((call) => call.arguments[0]),
      [`${USAGE}\n`],
    );
  });
});
