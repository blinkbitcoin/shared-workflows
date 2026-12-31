#!/usr/bin/env node
// The run summary of test-stories.yml, in plain words: what each adapter did, each red story
// with the command that runs it on a laptop, and which of "the stories", "a service they
// need" and "the machine" was at fault. It is also the verdict: it fails unless every
// adapter that is on ran all its stories green.
//
// In:  STORIES_RESULTS                     directory of the downloaded results, one directory
//                                          per machine (part.json and run*.json, run-stories.sh)
//      STORIES_<ADAPTER>                   none, smoke or full; Jest also affected, or record
//                                          (a full run that is recorded)
//      STORIES_<ADAPTER>_RESULT            the adapter's job result
//      STORIES_<ADAPTER>_SHARDS            JSON list of its parts (stories-plan.sh)
//      STORIES_WITHOUT                     requirements left out for want of a secret
//      STORIES_WITHOUT_WHY                 why that secret is not there (stories-plan.sh)
// Out: Markdown in $GITHUB_STEP_SUMMARY, or stdout. Exit: 0 all green, 1 anything else.
import { appendFileSync, existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ADAPTERS = [
  { name: 'jest', title: 'Jest', where: "the app's code on a simulated phone", phones: 2 },
  { name: 'browser', title: 'Browser', where: 'the app drawn in a real browser', phones: 1 },
  { name: 'emulator', title: 'Emulator', where: 'the built app on an Android emulator', phones: 1 },
];
const REPORTS = { jest: 'run-jest.json', browser: 'run-web.json', emulator: 'run.json' };
/** GitHub cuts a step's summary at 1 MiB; a run this red is one fault, not a hundred. */
const MOST = 100;

const readJson = (file) => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null);

/** Every machine's result: the directories that hold a part.json, however deep. */
export const readParts = (directory) => {
  if (!existsSync(directory)) return [];
  return readdirSync(directory, { recursive: true })
    .filter((file) => path.basename(file) === 'part.json')
    .toSorted()
    .map((file) => {
      const part = readJson(path.join(directory, file));
      const run = readJson(path.join(directory, path.dirname(file), REPORTS[part.adapter]));
      return { ...part, run };
    });
};

const count = (number, word) => `${number} ${number === 1 ? word : word.replace(/y$/, 'ie') + 's'}`;

/** What was left out for want of a requirement: every machine says it of the whole run. */
const leftOut = (ran) => {
  const most = {};
  for (const { run } of ran)
    for (const [need, number] of Object.entries(run.leftOut ?? {}))
      most[need] = Math.max(most[need] ?? 0, number);
  return Object.entries(most).map(([need, number]) => `${number} left out (need ${need})`);
};

/** The stories no run can play yet, by why. Each phone's machines count the same ones. */
const notYet = (ran) => {
  const phones = Map.groupBy(ran, (part) => part.phone);
  const [first = []] = phones.values();
  const total = {};
  for (const { run } of first)
    for (const [why, number] of Object.entries(run.held ?? {}))
      total[why] = (total[why] ?? 0) + number;
  return Object.entries(total).map(([why, number]) => `${number} cannot run yet (${why})`);
};

/** How a run of the affected stories picked them; null for any other run. */
const pick = (ran) => {
  const each = ran.map(({ run }) => run.affected).filter(Boolean);
  if (each.length === 0) return null;
  // Machines that compared with different records may differ: the most any picked is told.
  const most = (what) => Math.max(...each.map((one) => one[what]));
  const why = each.find((one) => one.why !== null)?.why ?? null;
  return { of: most('of'), picked: most('picked'), why };
};

/** The table's word for how many stories an adapter was given. */
const sizeOf = (size, picked) => {
  if (size === 'record') return 'full';
  if (picked === null) return size;
  return picked.why === null ? `affected: ${picked.picked} of ${picked.of}` : 'every one';
};

/** What became of one adapter: its state for the table, its reds, and whether it is at fault. */
export const judge = ({ name, size, result, machines, before }, parts) => {
  if (size === 'none') return { state: 'Off', detail: 'turned off in the workflow file', ok: true };
  if (result === 'skipped')
    return {
      state: 'Not started',
      detail: before === null ? 'an earlier job failed' : `${before} did not pass`,
      ok: false,
    };
  const mine = parts.filter((part) => part.adapter === name);
  const ran = mine.filter((part) => part.run !== null);
  const variants = ran.flatMap((part) =>
    part.run.variants.map((variant) => ({ phone: part.phone || null, ...variant })),
  );
  const of = (status) => variants.filter((variant) => variant.status === status);
  // The device's or the browser's own failure says nothing of the story it was playing.
  const broken = of('red').filter((variant) => variant.infrastructure);
  const red = of('red').filter((variant) => !variant.infrastructure);
  const picked = pick(ran);
  const idle = ran.length > 0 && of('green').length + of('red').length === 0;
  // Of a change's own stories there may be none, or none that can run here (one that needs a
  // physical phone, or a secret in a fork): no fault of the change, but told as what it is.
  const picks = picked !== null && picked.why === null;
  const down = [...new Set(mine.flatMap((part) => part.down))];
  const silent = Math.max(0, machines - ran.length);
  const faults = [
    ...(red.length > 0 ? [`${count(red.length, 'story')} failed`] : []),
    ...(broken.length > 0 ? [`${count(broken.length, 'story')} cut short by the machine`] : []),
    ...(down.length > 0 ? ['a service the stories need did not answer'] : []),
    ...(silent > 0 && down.length === 0 ? [`${count(silent, 'machine')} gave no result`] : []),
    // Green for want of any story to fail is no proof of anything.
    ...(idle && !picks ? ['no story ran'] : []),
  ];
  const ok = result === 'success' && faults.length === 0;
  const skipped = ran.reduce(
    (sum, { run }) => sum + (run.notDrawn?.length ?? 0) + (run.deviceSkipped?.length ?? 0),
    of('skipped').length,
  );
  const nothing =
    picked?.picked === 0
      ? 'the change affects no story'
      : 'nothing was proven: none of the stories the change can affect can run here';
  const tally = [
    `${of('green').length} passed`,
    `${skipped} skipped`,
    ...leftOut(ran),
    ...notYet(ran),
  ].join(', ');
  return {
    picked,
    state: ok ? 'Passed' : 'Failed',
    detail: [
      ...faults,
      ...(idle && picks ? [nothing] : []),
      ...(ok || faults.length > 0 ? [] : [`the job ended as ${result}`]),
      tally,
    ].join(', '),
    ok,
    red,
    broken,
    down,
    silent: down.length === 0 ? silent : 0,
  };
};

const cell = (text) => text.replaceAll('|', '\\|').replaceAll('\n', ' ');
/** A code block that what the app had on screen cannot close. */
const block = (text) => {
  const fence = '`'.repeat(Math.max(3, ...(text.match(/`+/g) ?? []).map((run) => run.length + 1)));
  return [fence, text, fence];
};

const command = (adapter, { storyId, phone }) =>
  `pnpm stories:${adapter} --id ${storyId}${phone === null ? '' : ` --phone ${phone}`}`;

const redStory = (adapter, story) => [
  `#### ${story.storyId}${story.phone === null ? '' : `, ${story.phone}`}: ${story.scenario}`,
  '',
  ...block(story.reason || 'no reason was given'),
  '',
  `Run it on your computer: \`${command(adapter, story)}\``,
  '',
];

const section = ({ name, title }, { red = [], broken = [], down = [], silent = 0 }) => {
  if (red.length + broken.length + down.length + silent === 0) return [];
  return [
    `### ${title}`,
    '',
    ...(down.length > 0
      ? [
          'A service the stories need did not answer. Run this again once it does; the stories may be fine:',
          '',
          ...block(down.join('\n')),
          '',
        ]
      : []),
    ...(silent > 0
      ? [
          `${count(silent, 'machine')} stopped before reporting any story. That is the setup or the machine, not a story: open the failed ${title} job above and read its red step.`,
          '',
        ]
      : []),
    ...(broken.length > 0
      ? [
          `What plays the stories failed during ${count(broken.length, 'story')}, twice each, so this says nothing of them: ${broken.map(({ storyId }) => storyId).join(', ')}. The first failure was:`,
          '',
          ...block(broken[0].reason),
          '',
        ]
      : []),
    ...red.slice(0, MOST).flatMap((story) => redStory(name, story)),
    ...(red.length > MOST ? [`And ${red.length - MOST} more, in the job's artifacts.`, ''] : []),
  ];
};

/** The whole page, and whether everything that was asked for passed. */
export const summarize = (adapters, parts, without, why) => {
  let before = null;
  const judged = adapters.map((adapter) => {
    const verdict = judge({ ...adapter, before }, parts);
    if (!verdict.ok && verdict.state === 'Failed') before ??= adapter.title;
    return { adapter, verdict };
  });
  const lines = [
    '## User stories',
    '',
    '| Where | Stories | Result | |',
    '| --- | --- | --- | --- |',
    ...judged.map(
      ({ adapter, verdict }) =>
        `| **${adapter.title}**: ${adapter.where} | ${sizeOf(adapter.size, verdict.picked ?? null)} | ${verdict.state} | ${cell(verdict.detail)} |`,
    ),
    '',
    ...(without === ''
      ? []
      : [
          '> [!WARNING]',
          `> The stories that need ${without} did not run: ${why}.`,
          '',
        ]),
    ...judged.flatMap(({ verdict: { picked } }) =>
      picked?.why
        ? [`Every story ran, not only those the change can affect: ${picked.why}.`, '']
        : [],
    ),
    ...judged.flatMap(({ adapter, verdict }) => section(adapter, verdict)),
  ];
  return { page: `${lines.join('\n').trimEnd()}\n`, ok: judged.every(({ verdict }) => verdict.ok) };
};

export const main = (env, io) => {
  const adapters = ADAPTERS.map((adapter) => {
    const key = `STORIES_${adapter.name.toUpperCase()}`;
    return {
      ...adapter,
      size: env[key] || 'none',
      result: env[`${key}_RESULT`] || 'skipped',
      machines: JSON.parse(env[`${key}_SHARDS`] || '[]').length * adapter.phones,
    };
  });
  const { page, ok } = summarize(
    adapters,
    readParts(env.STORIES_RESULTS || '.'),
    env.STORIES_WITHOUT ?? '',
    env.STORIES_WITHOUT_WHY ?? '',
  );
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, page);
  io.write(page);
  return ok ? 0 : 1;
};

// Not import.meta.main: the job runs on the machine's own Node, and one that does not know it
// would do nothing here and pass.
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url))
  process.exitCode = main(process.env, process.stdout);
