import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { main } from '../scripts/e2e/stories-record.mjs';

const commit = 'a'.repeat(40);

/** A results directory with a directory per machine: its phone, its record and its red stories. */
const results = (...machines) => {
  const directory = mkdtempSync(path.join(tmpdir(), 'stories-record-'));
  machines.forEach(({ phone = 'android', record, red = [], reported = true }, index) => {
    const at = path.join(directory, `stories-jest-${index}`, 'stories');
    mkdirSync(at, { recursive: true });
    const write = (name, value) => writeFileSync(path.join(at, name), JSON.stringify(value));
    write('part.json', { adapter: 'jest', phone, down: [] });
    // A machine that stopped before its end leaves neither of these.
    if (record === undefined) return;
    write('files-run.json', { formatVersion: 1, commit, ...record });
    if (!reported) return;
    write('run-jest.json', {
      variants: [{ id: 'x', status: 'green' }, ...red.map((id) => ({ id, status: 'red' }))],
    });
  });
  return directory;
};

const record = (...machines) => {
  const directory = results(...machines);
  const file = path.join(directory, 'record', 'files-run.json');
  let said = '';
  const status = main(
    { STORIES_RESULTS: directory, STORIES_RECORD: file },
    { write: (text) => (said += text) },
  );
  return { status, said, whole: existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null };
};

test('a story has the files it ran as either phone, over every machine', () => {
  const of = (files, stories) => ({ files, stories });
  const { status, said, whole } = record(
    { record: of(['a.ts', 'b.android.ts'], { one: [0, 1] }) },
    {
      phone: 'ios',
      record: of(['a.ts', 'b.ios.ts'], { one: [0, 1] }),
    },
    { record: of(['c.ts'], { two: [0], three: [] }) },
    { phone: 'ios', record: of(['c.ts'], { two: [0], three: [] }) },
  );
  assert.equal(status, 0);
  assert.equal(said, '3 stories, 4 files\n');
  assert.deepEqual(whole, {
    formatVersion: 1,
    commit,
    files: ['a.ts', 'b.android.ts', 'b.ios.ts', 'c.ts'],
    stories: { one: [0, 1, 2], two: [3], three: [] },
  });
});

test('a story that was red as one phone is left out, though the other recorded it', () => {
  const { whole } = record(
    { record: { files: ['a.ts'], stories: { one: [0], two: [0] } } },
    { phone: 'ios', record: { files: ['a.ts'], stories: { two: [0] } }, red: ['one'] },
  );
  assert.deepEqual(whole.stories, { two: [0] });
});

test('a story of a machine that gave nothing is left out, though the other phone recorded it', () => {
  const { whole } = record(
    { record: { files: ['a.ts'], stories: { one: [0] } } },
    { record: { files: ['a.ts'], stories: { two: [0] } } },
    { phone: 'ios' },
    { phone: 'ios', record: { files: ['a.ts'], stories: { one: [0] } }, reported: false },
    { phone: 'ios', record: { files: ['a.ts'], stories: { two: [0] } } },
  );
  assert.deepEqual(whole.stories, { two: [0] });
});

test('no record from any machine leaves the last one alone, and says so', () => {
  const { status, said, whole } = record({}, {});
  assert.equal(status, 0);
  assert.match(said, /^::warning::no machine noted/);
  assert.equal(whole, null);
});

test('machines that ran different commits leave the last record alone: what lies between is in none', () => {
  const one = { files: ['a.ts'], stories: { one: [0] } };
  const { status, said, whole } = record(
    { record: one },
    { phone: 'ios', record: { ...one, commit: 'b'.repeat(40) } },
  );
  assert.equal(status, 0);
  assert.match(said, /^::warning::the machines ran different commits/);
  assert.equal(whole, null);
});

test('run as a program', () => {
  const one = { files: ['a.ts'], stories: { one: [0] } };
  const directory = results({ record: one }, { phone: 'ios', record: one });
  const { status, stdout } = spawnSync(
    process.execPath,
    [path.join(import.meta.dirname, '../scripts/e2e/stories-record.mjs')],
    {
      env: {
        ...process.env,
        STORIES_RESULTS: directory,
        STORIES_RECORD: path.join(directory, 'r.json'),
      },
      encoding: 'utf8',
    },
  );
  assert.equal(status, 0);
  assert.equal(stdout, '1 stories, 1 files\n');
});
