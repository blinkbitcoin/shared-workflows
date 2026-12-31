import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { main, readParts } from '../scripts/e2e/stories-summary.mjs';

const REPORTS = { jest: 'run-jest.json', browser: 'run-web.json', emulator: 'run.json' };
const story = (storyId, status = 'green', more = {}) => ({
  id: `${storyId}--x`,
  storyId,
  scenario: 'Pay an invoice',
  status,
  reason: '',
  ...more,
});

/** A results directory with a directory per machine, as download-artifact leaves them. */
const results = (...machines) => {
  const directory = mkdtempSync(path.join(tmpdir(), 'stories-'));
  machines.forEach(({ adapter = 'jest', phone = '', down = [], run }, index) => {
    const at = path.join(directory, `stories-${adapter}-${index}`, 'stories');
    mkdirSync(at, { recursive: true });
    writeFileSync(path.join(at, 'part.json'), JSON.stringify({ adapter, phone, down }));
    if (run !== undefined) writeFileSync(path.join(at, REPORTS[adapter]), JSON.stringify(run));
  });
  return directory;
};

const summary = (env, ...machines) => {
  let page = '';
  const status = main(
    { STORIES_RESULTS: results(...machines), ...env },
    { write: (text) => (page += text) },
  );
  return { status, page };
};

const JEST = {
  STORIES_JEST: 'full',
  STORIES_JEST_RESULT: 'success',
  STORIES_JEST_SHARDS: '["1/1"]',
};
const both = (run) => [
  { phone: 'android', run },
  { phone: 'ios', run },
];

test('all green: a row for each adapter, and those that are off say so', () => {
  const run = { variants: [story('send-001'), story('send-002', 'skipped')], leftOut: {} };
  const { status, page } = summary(JEST, ...both(run));
  assert.equal(status, 0);
  assert.equal(
    page,
    `## User stories

| Where | Stories | Result | |
| --- | --- | --- | --- |
| **Jest**: the app's code on a simulated phone | full | Passed | 2 passed, 2 skipped |
| **Browser**: the app drawn in a real browser | none | Off | turned off in the workflow file |
| **Emulator**: the built app on an Android emulator | none | Off | turned off in the workflow file |
`,
  );
});

test('a red story: its phone, its title, what went wrong and the command that runs it', () => {
  const red = story('send-076', 'red', { reason: 'not on screen: "Sent"\nat step 4: see("Sent")' });
  const { status, page } = summary(
    { ...JEST, STORIES_JEST_RESULT: 'failure' },
    { phone: 'android', run: { variants: [red] } },
    { phone: 'ios', run: { variants: [story('send-076')] } },
  );
  assert.equal(status, 1);
  assert.match(page, /\| full \| Failed \| 1 story failed, 1 passed, 0 skipped \|/);
  assert.ok(
    page.includes(
      '#### send-076, android: Pay an invoice\n\n```\nnot on screen: "Sent"\nat step 4: see("Sent")\n```\n\n' +
        'Run it on your computer: `pnpm stories:jest --id send-076 --phone android`\n',
    ),
    page,
  );
});

test('a red story of an adapter without phones, whose reason holds a fence or is empty', () => {
  const env = {
    STORIES_BROWSER: 'smoke',
    STORIES_BROWSER_RESULT: 'failure',
    STORIES_BROWSER_SHARDS: '["1/1"]',
  };
  const variants = [
    story('map-001', 'red', { reason: 'saw ```` on screen' }),
    story('map-002', 'red'),
  ];
  const { page } = summary(env, { adapter: 'browser', run: { variants, notDrawn: [{ id: 'a' }] } });
  assert.match(page, /2 stories failed, 0 passed, 1 skipped/);
  assert.ok(
    page.includes('#### map-001: Pay an invoice\n\n`````\nsaw ```` on screen\n`````\n'),
    page,
  );
  assert.ok(page.includes('no reason was given'));
  assert.ok(page.includes('`pnpm stories:browser --id map-002`'));
});

test('a service that is down is named, and not taken for a machine that broke', () => {
  const { status, page } = summary(
    { ...JEST, STORIES_JEST_RESULT: 'failure' },
    { phone: 'android', down: ['The payment network does not answer'] },
    { phone: 'ios', down: ['The payment network does not answer'] },
  );
  assert.equal(status, 1);
  assert.match(page, /\| Failed \| a service the stories need did not answer, 0 passed/);
  assert.ok(page.includes('Run this again once it does'));
  assert.equal(page.split('The payment network does not answer').length, 2);
  assert.doesNotMatch(page, /machine/);
});

test('a machine that reported nothing fails the run, also when its job says it passed', () => {
  const run = { variants: [story('send-001')] };
  const { status, page } = summary(JEST, { phone: 'android', run });
  assert.equal(status, 1);
  assert.match(page, /\| Failed \| 1 machine gave no result, 1 passed/);
  assert.match(page, /1 machine stopped before reporting any story\. That is the setup/);
  const none = summary({ ...JEST, STORIES_JEST_RESULT: 'failure', STORIES_RESULTS: '/nowhere' });
  assert.match(none.page, /2 machines gave no result/);
});

test('a run that played no story at all fails', () => {
  const { status, page } = summary(JEST, ...both({ variants: [] }));
  assert.equal(status, 1);
  assert.match(page, /\| Failed \| no story ran, 0 passed, 0 skipped \|/);
});

test('a run whose every story was skipped played none, and fails', () => {
  const { status, page } = summary(JEST, ...both({ variants: [story('send-001', 'skipped')] }));
  assert.equal(status, 1);
  assert.match(page, /\| Failed \| no story ran, 0 passed, 2 skipped \|/);
});

test('the affected stories: how many of all, and one failing is a failure', () => {
  const affected = { of: 975, picked: 2, why: null };
  const env = { ...JEST, STORIES_JEST: 'affected' };
  const run = { variants: [story('send-001'), story('send-002')], affected };
  const { status, page } = summary(env, ...both(run));
  assert.equal(status, 0);
  assert.match(page, /\| affected: 2 of 975 \| Passed \| 4 passed, 0 skipped \|/);
  assert.doesNotMatch(page, /Every story ran/);
  const red = { variants: [story('send-001', 'red', { reason: 'x' })], affected };
  assert.equal(summary({ ...env, STORIES_JEST_RESULT: 'failure' }, ...both(red)).status, 1);
});

test('a change that affects no story passes with none played', () => {
  const run = { variants: [], affected: { of: 975, picked: 0, why: null } };
  const { status, page } = summary({ ...JEST, STORIES_JEST: 'affected' }, ...both(run));
  assert.equal(status, 0);
  assert.match(page, /\| affected: 0 of 975 \| Passed \| the change affects no story, 0 passed/);
});

test('a change whose stories cannot run here passes, and says that nothing was proven', () => {
  const affected = { of: 975, picked: 1, why: null };
  const run = { variants: [story('card-001', 'skipped')], affected };
  const { status, page } = summary({ ...JEST, STORIES_JEST: 'affected' }, ...both(run));
  assert.equal(status, 0);
  assert.match(
    page,
    /\| Passed \| nothing was proven: none of the stories the change can affect can run/,
  );
});

test('machines that compared with different records: the most, and why one ran every story', () => {
  const run = (picked, why = null) => ({
    variants: [story('send-001')],
    affected: { of: 975, picked, why },
  });
  const env = { ...JEST, STORIES_JEST: 'affected' };
  const differ = summary(env, { phone: 'android', run: run(2) }, { phone: 'ios', run: run(5) });
  assert.match(differ.page, /\| affected: 5 of 975 \|/);
  const every = summary(
    env,
    { phone: 'android', run: run(2) },
    { phone: 'ios', run: run(975, 'there is no record yet') },
  );
  assert.match(every.page, /\| every one \|/);
  assert.match(every.page, /can affect: there is no record yet\./);
});

test('every story, when the change cannot be told, with why; and none played is no pass', () => {
  const affected = {
    of: 1,
    picked: 1,
    why: 'pnpm-lock.yaml changed, and no story is recorded to run it',
  };
  const env = { ...JEST, STORIES_JEST: 'affected' };
  const { status, page } = summary(env, ...both({ variants: [story('send-001')], affected }));
  assert.equal(status, 0);
  assert.match(page, /\| every one \| Passed \|/);
  assert.ok(
    page.includes(
      'Every story ran, not only those the change can affect: pnpm-lock.yaml changed, and no story is recorded to run it.\n',
    ),
    page,
  );
  assert.equal(summary(env, ...both({ variants: [], affected })).status, 1);
});

test('a recorded run is a full one to its reader', () => {
  const { page } = summary(
    { ...JEST, STORIES_JEST: 'record' },
    ...both({ variants: [story('a-1')] }),
  );
  assert.match(page, /\| full \| Passed \|/);
});

test('stories that cannot run yet are counted once, over the machines and not the phones', () => {
  const run = (held) => ({ variants: [story('send-001')], held });
  const { status, page } = summary(
    { ...JEST, STORIES_JEST_SHARDS: '["1/2","2/2"]' },
    ...both(run({ pending: 40, 'needs-review': 12 })),
    ...both(run({})),
  );
  assert.equal(status, 0);
  assert.match(
    page,
    /4 passed, 0 skipped, 40 cannot run yet \(pending\), 12 cannot run yet \(needs-review\)/,
  );
});

test('a story the emulator broke down under is the machine’s fault, not a red story', () => {
  const env = {
    STORIES_EMULATOR: 'full',
    STORIES_EMULATOR_RESULT: 'failure',
    STORIES_EMULATOR_SHARDS: '["1/1"]',
  };
  const lost = { infrastructure: true, reason: 'device offline' };
  const variants = [
    story('send-001', 'red', lost),
    story('send-002', 'red', lost),
    story('send-003', 'red', { reason: 'no "Sent"' }),
  ];
  const { status, page } = summary(env, { adapter: 'emulator', run: { variants } });
  assert.equal(status, 1);
  assert.match(page, /\| Failed \| 1 story failed, 2 stories cut short by the machine, 0 passed/);
  assert.match(
    page,
    /failed during 2 stories, twice each, so this says nothing of them: send-001, send-002\./,
  );
  assert.ok(page.includes('```\ndevice offline\n```'), page);
  assert.deepEqual(page.match(/^#### \S+/gm), ['#### send-003:']);
});

test('a job that failed with every story green still fails', () => {
  const run = { variants: [story('send-001')] };
  const { status, page } = summary({ ...JEST, STORIES_JEST_RESULT: 'cancelled' }, ...both(run));
  assert.equal(status, 1);
  assert.match(page, /\| Failed \| the job ended as cancelled, 2 passed, 0 skipped \|/);
});

test('an adapter that is on and was not started says which one stopped it', () => {
  const run = { variants: [story('send-001', 'red', { reason: 'x' })] };
  const env = {
    STORIES_BROWSER: 'full',
    STORIES_EMULATOR: 'full',
    STORIES_EMULATOR_RESULT: 'skipped',
  };
  const { page } = summary({ ...JEST, ...env, STORIES_JEST_RESULT: 'failure' }, ...both(run));
  assert.match(page, /real browser \| full \| Not started \| Jest did not pass \|/);
  assert.match(page, /Android emulator \| full \| Not started \| Jest did not pass \|/);
  const alone = summary({ STORIES_JEST: 'full' });
  assert.equal(alone.status, 1);
  assert.match(alone.page, /Not started \| an earlier job failed/);
});

test('what was left out is counted once, whatever number of machines say it', () => {
  const run = {
    variants: [story('send-001')],
    deviceSkipped: ['send-002'],
    leftOut: { 'credentials:payments': 579 },
  };
  const env = {
    STORIES_EMULATOR: 'full',
    STORIES_EMULATOR_RESULT: 'success',
    STORIES_EMULATOR_SHARDS: '["1/2","2/2"]',
    STORIES_WITHOUT: 'credentials:payments',
    STORIES_WITHOUT_WHY: 'PAY_KEY in stories-secrets was not provided',
  };
  const { status, page } = summary(env, { adapter: 'emulator', run }, { adapter: 'emulator', run });
  assert.equal(status, 0);
  assert.match(page, /2 passed, 2 skipped, 579 left out \(need credentials:payments\)/);
  assert.match(
    page,
    /> \[!WARNING\]\n> The stories that need credentials:payments did not run: PAY_KEY in stories-secrets was not provided\.\n/,
  );
});

test('a run with more reds than the page holds says how many more there are', () => {
  const variants = Array.from({ length: 103 }, (_, at) => story(`send-${at}`, 'red'));
  const { page } = summary({ ...JEST, STORIES_JEST_RESULT: 'failure' }, ...both({ variants }));
  assert.equal(page.match(/^#### /gm).length, 100);
  assert.match(page, /And 106 more, in the job's artifacts\./);
});

test('the program writes the page to the job summary and exits with the verdict', () => {
  const script = new URL('../scripts/e2e/stories-summary.mjs', import.meta.url).pathname;
  const directory = results();
  const file = path.join(directory, 'summary.md');
  const run = (env) =>
    spawnSync(process.execPath, [script], {
      cwd: directory,
      encoding: 'utf8',
      env: { PATH: process.env.PATH, ...env },
    });
  const off = run({ GITHUB_STEP_SUMMARY: file });
  assert.equal(off.status, 0, off.stderr);
  assert.equal(readFileSync(file, 'utf8'), off.stdout);
  assert.equal(run({ STORIES_JEST: 'full' }).status, 1);
  assert.deepEqual(readParts(directory), []);
});
