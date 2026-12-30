import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { main } from '../scripts/e2e/stories-record.mjs';

const commit = 'a'.repeat(40);

/** A results directory with a directory per machine: its record, and its red stories. */
const results = (...machines) => {
  const directory = mkdtempSync(path.join(tmpdir(), 'stories-record-'));
  machines.forEach(({ record, red = [] }, index) => {
    const at = path.join(directory, `stories-jest-${index}`, 'stories');
    mkdirSync(at, { recursive: true });
    const variants = [{ id: 'x', status: 'green' }, ...red.map((id) => ({ id, status: 'red' }))];
    writeFileSync(path.join(at, 'run-jest.json'), JSON.stringify({ variants }));
    if (record !== undefined)
      writeFileSync(
        path.join(at, 'files-run.json'),
        JSON.stringify({ formatVersion: 1, commit, ...record }),
      );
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
  const { status, said, whole } = record(
    { record: { files: ['a.ts', 'b.android.ts'], stories: { one: [0, 1] } } },
    { record: { files: ['a.ts', 'b.ios.ts'], stories: { one: [0, 1] } } },
    { record: { files: ['c.ts'], stories: { two: [0], three: [] } } },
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
    { record: { files: ['a.ts'], stories: { two: [0] } }, red: ['one'] },
  );
  assert.deepEqual(whole.stories, { two: [0] });
});

test('no record from any machine leaves the last one alone, and says so', () => {
  const { status, said, whole } = record({}, {});
  assert.equal(status, 0);
  assert.match(said, /^::warning::no machine noted/);
  assert.equal(whole, null);
});

test('run as a program', () => {
  const directory = results({ record: { files: ['a.ts'], stories: { one: [0] } } });
  const { status, stdout } = spawnSync(
    process.execPath,
    [path.join(import.meta.dirname, '../scripts/e2e/stories-record.mjs')],
    {
      env: { ...process.env, STORIES_RESULTS: directory, STORIES_RECORD: path.join(directory, 'r.json') },
      encoding: 'utf8',
    },
  );
  assert.equal(status, 0);
  assert.equal(stdout, '1 stories, 1 files\n');
});
