import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { runCli } from '../../../src/cli/run.mts';
import { recordJson } from '../../../src/domain/files-record.mts';
import { toBytes, toText } from '../../../src/domain/text.mts';
import { contractRuntime, CLI_DIR as DIR } from '../../support/contract.mts';
import { type Call, failed, ok, scriptedRunner } from '../../support/fakes.mts';

const READY = 'settings-044--a-trial-account-has-no-login-methods-group';
const COMMIT = 'c'.repeat(40);
const DIFF = `diff --name-status --no-renames --no-relative -z ${COMMIT}`;
const RECORD = `${DIR}/reports/files-run.json`;
const jest = {
  stories: '../jest/stories',
  story: '../jest/story.ts',
  config: '../jest.config.js',
  ignore: ['ios/**'],
  texts: ['app/en.ts'],
};

type Git = Readonly<Record<string, string>>;

/** An app in a folder of its repository, a git that answers by command, and a Jest that passes. */
const setUp = async (contract: Record<string, unknown> = { jest }) => {
  const state: {
    git: Git;
    status: (file: string, phone: string) => string;
    ran: readonly string[];
  } = { git: {}, status: () => 'passed', ran: [] };
  let notes = 0;
  const git = ({ args }: Call) => {
    const answer = state.git[args.join(' ')];
    return answer === undefined ? failed('git cannot say') : ok(answer);
  };
  const runner = scriptedRunner((call) => {
    if (call.command === 'git') return git(call);
    const { args, options } = call;
    const phone = args[args.indexOf('--selectProjects') + 1] as string;
    const testResults = args.slice(args.indexOf('--runTestsByPath') + 1).map((name) => {
      const status = state.status(name, phone);
      const directory = options?.env?.STORY_FILES_RUN;
      if (directory && status === 'passed')
        runtime.fs.files.set(
          `${directory}/${++notes}.json`,
          toBytes(
            JSON.stringify({
              test: name,
              files: [...state.ran, `app/only.${phone}.ts`],
              lookedFor: ['text: "Go back"', `pattern: "Seen as ${phone}.*"`],
            }),
          ),
        );
      return { name, message: '', assertionResults: [{ status, title: 'x', failureMessages: [] }] };
    });
    runtime.fs.files.set(
      args[args.indexOf('--outputFile') + 1] as string,
      toBytes(JSON.stringify({ testResults })),
    );
    return ok();
  });
  const { runtime } = await contractRuntime(contract, runner);
  const cli = (...argv: string[]) =>
    runCli(['run', '--jest', ...argv, '--config', 'user-stories/c.mts'], runtime);
  assert.equal(await runCli(['compile', '--config', 'user-stories/c.mts'], runtime), 0);
  const messages = () => runtime.logger.lines.map(([, message]) => message);
  const json = (file: string) => {
    const bytes = runtime.fs.files.get(file);
    return bytes === undefined ? null : JSON.parse(toText(bytes));
  };
  const report = () => json(`${DIR}/reports/run-jest.json`);
  const ids = (): string[] => [
    ...new Set<string>(report().variants.map(({ id }: { id: string }) => id)),
  ];
  return { runtime, runner, state, cli, messages, json, report, ids };
};

describe('run --jest --record', () => {
  it('writes which files each story ran on either phone, at this commit', async () => {
    const { runtime, runner, state, cli, messages, json } = await setUp();
    state.git = { 'rev-parse HEAD': `${COMMIT}\n` };
    state.ran = ['app/home.tsx'];
    assert.equal(await cli('--record', '--id', 'settings-044'), 0, messages().join('\n'));
    assert.deepEqual(json(RECORD), {
      formatVersion: 1,
      commit: COMMIT,
      files: ['app/home.tsx', 'app/only.android.ts', 'app/only.ios.ts'],
      stories: { [READY]: [0, 1, 2] },
      texts: ['Go back', 'Seen as android', 'Seen as ios'],
      lookedFor: { [READY]: [0, 1, 2] },
    });
    assert.deepEqual(runner.calls[0]?.options?.env, {
      STORY_FILES_RUN: '/tmp/story-contract-files-1',
    });
    assert.ok(runtime.fs.removedTempDirs.includes('/tmp/story-contract-files-1'));
  });

  it('says nothing of a story that was red on a phone, and that a skipped one ran none', async () => {
    const { state, cli, json } = await setUp();
    state.git = { 'rev-parse HEAD': COMMIT };
    state.status = (file, phone) => {
      if (!file.includes('settings-044')) return 'pending';
      return phone === 'ios' ? 'failed' : 'passed';
    };
    assert.equal(await cli('--record'), 1);
    const { stories } = json(RECORD);
    assert.equal(stories[READY], undefined);
    assert.equal(Object.keys(stories).length, 2);
    assert.deepEqual(new Set(Object.values(stories).map(String)), new Set(['']));
  });

  it('needs the commit, and leaves no old record', async () => {
    const { runtime, cli, messages, json } = await setUp();
    runtime.fs.files.set(RECORD, toBytes('old'));
    assert.equal(await cli('--record'), 1);
    assert.equal(messages().at(-1), 'run --record needs the commit, and git names none');
    assert.equal(json(RECORD), null);
  });
});

describe('run --jest --affected', () => {
  const SEND = 'app/send.tsx';
  /** A record in which every story ran Home, and `READY` alone the file that changed. */
  const changed = async (listed: string, more: Git = {}, contract?: Record<string, unknown>) => {
    const all = await setUp(contract);
    assert.equal(await all.cli('--phone', 'ios'), 0);
    const every = all.ids();
    const run = Object.fromEntries(
      every.map((id) => [id, id === READY ? ['app/home.tsx', SEND] : ['app/home.tsx']]),
    );
    all.runtime.fs.files.set(
      '/repo/record.json',
      toBytes(recordJson({ commit: COMMIT, run, texts: { [READY]: ['Go back'] } })),
    );
    all.state.git = {
      'rev-parse --show-toplevel': '/repo\n',
      'rev-parse --show-prefix': '\n',
      [DIFF]: listed,
      ...more,
    };
    const affected = () => all.cli('--phone', 'ios', '--affected', 'record.json');
    return { ...all, every, affected };
  };

  it('runs the stories that ran what changed, and says how many of all', async () => {
    const { runtime, affected, ids, every, report, messages } = await changed(`M\0${SEND}\0`, {
      [`show ${COMMIT}:${SEND}`]: 'export const send = () => 1;',
    });
    runtime.fs.files.set(`/repo/${SEND}`, toBytes('export const send = () => 2;'));
    assert.equal(await affected(), 0, messages().join('\n'));
    assert.deepEqual(ids(), [READY]);
    assert.deepEqual(report().affected, { of: every.length, picked: 1, why: null });
    assert.ok(messages().includes(`1 of ${every.length} stories can be affected by the change`));
    // The same code in another layout is no change.
    runtime.fs.files.set(`/repo/${SEND}`, toBytes('export const send =\n  () => 1;'));
    assert.equal(await affected(), 0);
    assert.deepEqual(ids(), []);
    assert.equal(report().affected.picked, 0);
  });

  it('runs a story whose test changed, and no story for a file it is told to ignore', async () => {
    const test = `jest/stories/settings/${READY}.story.spec.tsx`;
    const { runtime, affected, ids } = await changed(`M\0${test}\0D\0ios/Podfile\0`, {
      [`show ${COMMIT}:${test}`]: 'as it was',
      [`show ${COMMIT}:ios/Podfile`]: '',
    });
    assert.ok(runtime.fs.files.has(`/repo/${test}`));
    assert.equal(await affected(), 0);
    assert.deepEqual(ids(), [READY]);
  });

  it('always runs the smoke set', async () => {
    const { affected, ids } = await changed('', {}, { jest, smoke: ['settings-044'] });
    assert.equal(await affected(), 0);
    assert.deepEqual(ids(), [READY]);
  });

  it('holds the smoke set to stories that are there', async () => {
    const { cli, messages } = await setUp({ jest, smoke: ['settings-900'] });
    assert.equal(await cli('--affected', 'record.json'), 1);
    assert.equal(messages().at(-1), 'contract.smoke names no story: settings-900');
  });

  it('runs the stories that looked for a changed text, also one their test does not name', async () => {
    const { runtime, affected, ids } = await changed('M\0app/en.ts\0', {
      [`show ${COMMIT}:app/en.ts`]: "export default { back: 'Go back' };",
    });
    runtime.fs.files.set('/repo/app/en.ts', toBytes("export default { back: 'Return' };"));
    assert.equal(await affected(), 0);
    assert.deepEqual(ids(), [READY]);
  });

  it('passes over what the tests are compiled from: they are what runs', async () => {
    const from = 'user-stories/settings/a.feature';
    const { runtime, affected, ids } = await changed(`A\0${from}\0`);
    runtime.fs.files.set(`/repo/${from}`, toBytes('Feature: a'));
    assert.equal(await affected(), 0);
    assert.deepEqual(ids(), []);
  });

  it('compares a change of many files, a few at a time', async () => {
    const names = Array.from({ length: 40 }, (_, at) => `app/new-${at}.md`);
    const { runtime, affected, ids } = await changed(names.map((name) => `A\0${name}\0`).join(''));
    for (const name of names) runtime.fs.files.set(`/repo/${name}`, toBytes('x'));
    assert.equal(await affected(), 0);
    assert.deepEqual(ids(), []);
  });

  it('knows a file outside the app’s folder from one in it', async () => {
    const { runtime, affected, ids, every, report } = await changed(`M\0${SEND}\0`, {
      'rev-parse --show-prefix': 'mobile/\n',
      [`show ${COMMIT}:${SEND}`]: 'send(1);',
    });
    runtime.fs.files.set(`/repo/${SEND}`, toBytes('send(2);'));
    assert.equal(await affected(), 0);
    assert.deepEqual(ids(), every);
    assert.equal(report().affected.why, `../${SEND} changed, and no story is recorded to run it`);
  });

  it('runs every story when it cannot tell, and says why', async () => {
    const { runtime, state, affected, ids, every, report, messages } = await changed('');
    const why = async (reason: RegExp) => {
      assert.equal(await affected(), 0);
      assert.deepEqual(ids(), every);
      assert.match(report().affected.why, reason);
      assert.ok(messages().includes(`every story runs: ${report().affected.why}`));
    };
    const git = state.git;
    const unknown = /what changed since the recorded run, of ccccccccc, is not known/;
    state.git = { 'rev-parse --show-toplevel': '/repo' };
    await why(unknown);
    // A file git will not show is not one that is new.
    state.git = { ...git, [DIFF]: `M\0${SEND}\0` };
    await why(unknown);
    state.git = { ...git, [DIFF]: 'A\0a-link-to-a-folder\0' };
    await why(unknown);
    // Nor is what git says in a way it never does a file.
    state.git = { ...git, [DIFF]: 'M\0' };
    await why(unknown);
    runtime.fs.files.set('/repo/record.json', toBytes('{}'));
    await why(/cannot be read/);
    runtime.fs.files.delete('/repo/record.json');
    await why(/no record yet/);
  });

  it('needs the Jest section', async () => {
    const { cli, messages } = await setUp({});
    assert.equal(await cli('--affected', 'record.json'), 1);
    assert.equal(messages().at(-1), 'run --jest needs a contract.jest section');
  });
});
