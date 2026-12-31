import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { runCli } from '../../../src/cli/run.mts';
import { toBytes, toText } from '../../../src/domain/text.mts';
import { contractRuntime, CLI_DIR as DIR } from '../../support/contract.mts';
import { ok, scriptedRunner } from '../../support/fakes.mts';

const READY = 'settings-044--a-trial-account-has-no-login-methods-group';
const jest = {
  stories: '../jest/stories',
  story: '../jest/story.ts',
  config: '../jest.config.js',
};
/** Every settings story hosted, in an account only one story can hold at a time. */
const ONE_AT_A_TIME = {
  jest: { ...jest, exclusive: [{ fixture: 'account', param: 'namespace' }] },
  fixtureFlows: { account: 'fixtures/account.yaml' },
  namespaces: {
    tag: 'account',
    values: { custodial: 'Hosted.' },
    overrides: 'namespaces.json',
    rules: [{ name: 'settings', namespaces: ['custodial'], area: 'settings' }],
    fixture: { name: 'account', param: 'namespace' },
  },
};

type Test = {
  readonly status: string;
  readonly title?: string;
  readonly failureMessages?: string[];
};

/** The CLI with a Jest that says the same of every file it is given, or leaves no report. */
const setUp = async (contract: Record<string, unknown> = { jest }) => {
  const state: { says: Test | null; forgets: RegExp; code: number } = {
    code: 0,
    says: { status: 'passed' },
    forgets: /^$/,
  };
  const runner = scriptedRunner(({ args }) => {
    const files = args.slice(args.indexOf('--runTestsByPath') + 1);
    const report = args[args.indexOf('--outputFile') + 1] as string;
    if (state.says !== null)
      runtime.fs.files.set(
        report,
        toBytes(
          JSON.stringify({
            testResults: files
              .filter((file) => !state.forgets.test(file))
              .map((name) => ({ name, message: '', assertionResults: [state.says] })),
          }),
        ),
      );
    return { ...ok(), code: state.code };
  });
  const { runtime } = await contractRuntime(contract, runner);
  const cli = (...argv: string[]) => runCli([...argv, '--config', 'user-stories/c.mts'], runtime);
  const messages = () => runtime.logger.lines.map(([, message]) => message);
  const report = () => {
    const bytes = runtime.fs.files.get(`${DIR}/reports/run-jest.json`);
    return bytes === undefined ? null : JSON.parse(toText(bytes));
  };
  assert.equal(await cli('compile'), 0);
  return { runtime, runner, state, cli, messages, report };
};

describe('run --jest', () => {
  it('runs the generated tests in the app’s Jest as each phone, and reports them', async () => {
    const { runtime, runner, cli, messages, report } = await setUp();
    assert.equal(await cli('run', '--jest', '--id', 'settings-044'), 0, messages().join('\n'));
    assert.deepEqual(
      runner.calls.map(({ command, args }) => [command, ...args]),
      ['android', 'ios'].map((phone, index) => [
        'pnpm',
        'exec',
        'jest',
        '--config',
        '/repo/jest.config.js',
        '--selectProjects',
        phone,
        '--json',
        '--outputFile',
        `/tmp/story-contract-jest-${index + 1}/report.json`,
        '--runTestsByPath',
        `/repo/jest/stories/settings/${READY}.story.spec.tsx`,
      ]),
    );
    assert.deepEqual(runner.calls[0]?.options, { cwd: runtime.cwd, echo: true });
    assert.equal(runtime.fs.removedTempDirs.length, 2);
    assert.ok(messages().includes('running 1 stories in Jest, as android'));
    assert.equal(messages().at(-1), '2 green, 0 red, 0 skipped');
    assert.deepEqual(report(), {
      formatVersion: 1,
      variants: ['android', 'ios'].map((phone) => ({
        id: READY,
        storyId: 'settings-044',
        scenario: 'A trial account has no Login methods group',
        phone,
        status: 'green',
        reason: '',
      })),
      held: {},
      leftOut: {},
    });
  });

  it('runs as one phone, with as many workers as it is told', async () => {
    const { runner, cli } = await setUp();
    assert.equal(await cli('run', '--jest', '--phone', 'ios', '--workers', '3'), 0);
    assert.equal(runner.calls.length, 1);
    const args = runner.calls[0]?.args.join(' ') ?? '';
    assert.match(args, /--selectProjects ios --maxWorkers 3 --json/);
  });

  it('has Jest keep what it compiled where it is told, for both of its runs', async () => {
    const { runner, cli } = await setUp();
    assert.equal(await cli('run', '--jest', '--phone', 'ios', '--cache', '/kept/jest'), 0);
    for (const { args } of runner.calls)
      assert.match(args.join(' '), /--selectProjects ios --cacheDirectory \/kept\/jest --/);
  });

  it('fails on a red story, and says what was wrong with it', async () => {
    const { state, cli, messages, report } = await setUp();
    state.says = { status: 'failed', failureMessages: ['not on screen: "Sent"\nat step 4: see()'] };
    assert.equal(await cli('run', '--jest', '--phone', 'android', '--id', 'settings-044'), 1);
    assert.ok(
      messages().includes(`red: ${READY} (android): not on screen: "Sent"\nat step 4: see()`),
    );
    assert.equal(messages().at(-1), `1 stories red (${DIR}/reports/run-jest.json)`);
    assert.equal(report().variants[0].status, 'red');
  });

  it('fails when Jest fails with no story red, and keeps the report', async () => {
    const { state, cli, messages, report } = await setUp();
    state.code = 1;
    assert.equal(await cli('run', '--jest', '--id', 'settings-044'), 1);
    assert.equal(
      messages().at(-1),
      ['android', 'ios']
        .map(
          (phone) =>
            `Jest ended with 1 as ${phone} though no story was red: see what it said above`,
        )
        .join('; '),
    );
    assert.equal(report().variants[0].status, 'green');
    state.says = { status: 'failed', failureMessages: ['x'] };
    assert.equal(await cli('run', '--jest', '--id', 'settings-044'), 1);
    assert.match(messages().at(-1) ?? '', /2 stories red/);
  });

  it('counts the stories no run can play yet, by why', async () => {
    const { cli, report } = await setUp();
    assert.equal(await cli('run', '--jest', '--phone', 'ios'), 0);
    assert.ok(report().held.pending > 0, JSON.stringify(report().held));
  });

  it('counts a story Jest skipped, with why', async () => {
    const { state, cli, messages, report } = await setUp();
    state.says = { status: 'pending', title: 'settings-044: x [blocked: no backend]' };
    assert.equal(await cli('run', '--jest', '--phone', 'android', '--id', 'settings-044'), 0);
    assert.equal(messages().at(-1), '0 green, 0 red, 1 skipped');
    assert.equal(report().variants[0].reason, 'blocked: no backend');
  });

  it('calls a story red that Jest said nothing of', async () => {
    const { state, cli, report } = await setUp();
    state.forgets = /settings-044/;
    assert.equal(await cli('run', '--jest', '--phone', 'android', '--id', 'settings-044'), 1);
    assert.equal(report().variants[0].reason, 'Jest reported nothing for this story');
  });

  it('runs what only one story can hold after the rest, one at a time', async () => {
    const { runner, cli, messages } = await setUp(ONE_AT_A_TIME);
    assert.equal(await cli('run', '--jest', '--phone', 'android'), 0, messages().join('\n'));
    const [together, alone] = runner.calls.map(({ args }) => args.join(' '));
    assert.doesNotMatch(together ?? '', /\.serial\.|--runInBand/);
    assert.match(alone ?? '', /--runInBand .*\/custodial\/settings\/settings-044--.*\.serial\./);
    assert.equal(runner.calls.length, 2);
  });

  it('leaves no report when Jest leaves none', async () => {
    const { runtime, state, cli, messages, report } = await setUp();
    assert.equal(await cli('run', '--jest'), 0);
    state.says = null;
    assert.equal(await cli('run', '--jest'), 1);
    assert.match(messages().at(-1) ?? '', /Jest left no report of the android stories/);
    assert.equal(report(), null);
    assert.equal(runtime.fs.removedTempDirs.length, 3);
  });

  it('refuses tests that are not what compile writes', async () => {
    const { runtime, runner, cli, messages } = await setUp();
    const file = `/repo/jest/stories/settings/${READY}.story.spec.tsx`;
    runtime.fs.files.set(file, toBytes('edited by hand'));
    assert.equal(await cli('run', '--jest'), 1);
    assert.equal(messages().at(-1), `${file} is not what compile writes: run compile first`);
    runtime.fs.files.delete(file);
    assert.equal(await cli('run', '--jest'), 1);
    assert.deepEqual(runner.calls, []);
  });

  it('needs the section and its configuration', async () => {
    const none = await setUp({});
    assert.equal(await none.cli('run', '--jest'), 1);
    assert.equal(none.messages().at(-1), 'run --jest needs a contract.jest section');
    const { config: _config, ...rest } = jest;
    const half = await setUp({ jest: rest });
    assert.equal(await half.cli('run', '--jest'), 1);
    assert.equal(half.messages().at(-1), 'run --jest needs contract.jest.config');
  });
});

describe('what a run takes', () => {
  it('takes the smoke set alone, and refuses a name no story has', async () => {
    const { cli, messages, report } = await setUp({ jest, smoke: ['settings-044'] });
    assert.equal(await cli('run', '--jest', '--smoke', '--phone', 'ios'), 0);
    assert.deepEqual(
      report().variants.map(({ id }: { id: string }) => id),
      [READY],
    );
    // A name outside the area asked for is not a mistake.
    assert.equal(await cli('run', '--jest', '--smoke', '--area', 'send'), 0);
    const wrong = await setUp({ jest, smoke: ['gone-1'] });
    assert.equal(await wrong.cli('run', '--jest', '--smoke'), 1);
    assert.equal(wrong.messages().at(-1), 'contract.smoke names no story: gone-1');
    const none = await setUp();
    assert.equal(await none.cli('run', '--jest', '--smoke'), 1);
    assert.match(none.messages().at(-1) ?? '', /run --smoke needs contract\.smoke/);
    assert.ok(messages().length > 0);
  });

  it('says how many stories a requirement left out', async () => {
    const hosted = { ...ONE_AT_A_TIME.namespaces, requires: { custodial: ['backend:hosted'] } };
    const { cli, messages, report } = await setUp({
      ...ONE_AT_A_TIME,
      available: ['backend:hosted'],
      namespaces: hosted,
    });
    assert.equal(await cli('run', '--jest', '--phone', 'ios'), 0);
    const every = report().variants.length;
    assert.equal(await cli('run', '--jest', '--phone', 'ios', '--without', 'backend:hosted'), 0);
    assert.ok(messages().includes('left out: 1 that need backend:hosted'));
    assert.deepEqual(report().leftOut, { 'backend:hosted': 1 });
    assert.equal(report().variants.length, every - 1);
    // Misspelt, it would leave out nothing: refused, but not when only some stories are asked for.
    const wrong = ['run', '--jest', '--phone', 'ios', '--without', 'backend:hostd'];
    assert.equal(await cli(...wrong), 1);
    assert.equal(messages().at(-1), '--without: no story needs backend:hostd');
    assert.equal(await cli(...wrong, '--area', 'settings'), 0);
  });

  it('runs every story once over the parts of a split run', async () => {
    const { cli, report } = await setUp();
    const ids: string[] = [];
    for (const part of ['1/2', '2/2']) {
      assert.equal(await cli('run', '--jest', '--phone', 'ios', '--shard', part), 0);
      ids.push(...report().variants.map(({ id }: { id: string }) => id));
    }
    assert.equal(ids.length, 3);
    assert.equal(new Set(ids).size, 3);
  });

  it('writes its report where it is told', async () => {
    const { runtime, cli, report } = await setUp();
    const run = ['run', '--jest', '--phone', 'ios', '--reports', 'out/stories'];
    assert.equal(await cli(...run), 0);
    assert.equal(report(), null);
    assert.ok(runtime.fs.files.has(`${runtime.cwd}/out/stories/run-jest.json`));
  });

  it('refuses options that do not go together', async () => {
    const { cli, messages } = await setUp();
    for (const [options, message] of [
      [['--web', '--jest'], /one at a time: --web or --jest/],
      [['--phone', 'ios'], /--phone is for run --jest/],
      [['--cache', 'jest'], /--cache is for run --jest/],
      [['--jest', '--device', 'x'], /--runtime, --device and --coverage are not for run --jest/],
      [['--shard', '3/2'], /--shard takes a part and how many there are, as 2\/4, not "3\/2"/],
      [['--shard', 'half'], /--shard takes a part/],
      [['--jest', '--phone', 'nokia'], /--phone/],
      [['--record'], /--record and --affected are for run --jest/],
      [['--web', '--affected', 'x.json'], /--record and --affected are for run --jest/],
      [['--jest', '--record', '--affected', 'x.json'], /one at a time: --record or --affected/],
    ] as const) {
      assert.equal(await cli('run', ...options), 2, options.join(' '));
      assert.match(messages().at(-1) ?? '', message);
    }
  });
});
