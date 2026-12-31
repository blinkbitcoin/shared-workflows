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

  it('is null when a story’s files are damaged: a part of them would pick too few', () => {
    for (const stories of [{ a: [3] }, { a: [0], b: 'x' }, { a: [0, null] }])
      assert.equal(
        parseRecord(JSON.stringify({ formatVersion: 1, commit, files: ['a.ts'], stories })),
        null,
      );
  });
});
