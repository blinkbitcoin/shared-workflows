import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseRecord, recordJson } from '../../../src/domain/files-record.mts';

const commit = 'a'.repeat(40);

describe('the record of the files each story ran', () => {
  it('reads what it wrote, each file named once', () => {
    const run = {
      'send-001': ['app/send.tsx', 'app/home.tsx'],
      'map-001': ['app/home.tsx'],
      x: [],
    };
    const written = recordJson({ commit, run });
    assert.equal(written.match(/home\.tsx/g)?.length, 1);
    assert.deepEqual(parseRecord(written), { commit, run });
  });

  it('is null for what this version did not write', () => {
    const good = { formatVersion: 1, commit, files: [], stories: {} };
    assert.deepEqual(parseRecord(JSON.stringify(good)), { commit, run: {} });
    for (const raw of [
      '{',
      '[]',
      'null',
      JSON.stringify({ ...good, formatVersion: 2 }),
      JSON.stringify({ ...good, commit: '--output=x' }),
      JSON.stringify({ ...good, commit: undefined }),
      JSON.stringify({ ...good, stories: undefined }),
    ])
      assert.equal(parseRecord(raw), null, raw);
  });

  it('gives a story whose files are damaged no file of the app’s', () => {
    const raw = { formatVersion: 1, commit, files: 'x', stories: { a: [3], b: 'x' } };
    assert.deepEqual(parseRecord(JSON.stringify(raw))?.run, { a: [''], b: [] });
  });
});
