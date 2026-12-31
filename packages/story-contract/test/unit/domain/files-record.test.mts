import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseRecord, recordJson } from '../../../src/domain/files-record.mts';

const commit = 'a'.repeat(40);

describe('the record of what each story ran', () => {
  it('reads what it wrote, each file and text named once', () => {
    const run = {
      'send-001': ['app/send.tsx', 'app/home.tsx'],
      'map-001': ['app/home.tsx'],
      x: [],
    };
    const texts = { 'send-001': ['Send', 'Go back'], 'map-001': ['Go back'], x: [] };
    const written = recordJson({ commit, run, texts });
    assert.equal(written.match(/home\.tsx/g)?.length, 1);
    assert.equal(written.match(/Go back/g)?.length, 1);
    assert.deepEqual(parseRecord(written), { commit, run, texts });
  });

  it('is null for what this version did not write', () => {
    const good = { formatVersion: 1, commit, files: [], stories: {}, texts: [], lookedFor: {} };
    assert.deepEqual(parseRecord(JSON.stringify(good)), { commit, run: {}, texts: {} });
    for (const raw of [
      '{',
      '[]',
      'null',
      JSON.stringify({ ...good, formatVersion: 2 }),
      JSON.stringify({ ...good, commit: '--output=x' }),
      JSON.stringify({ ...good, commit: undefined }),
      JSON.stringify({ ...good, stories: undefined }),
      JSON.stringify({ ...good, lookedFor: undefined }),
    ])
      assert.equal(parseRecord(raw), null, raw);
  });

  it('gives a story whose lists are damaged no file of the app’s, and a text every other holds', () => {
    const stories = { a: [3], b: 'x' };
    const raw = { formatVersion: 1, commit, files: 'x', stories, texts: [], lookedFor: { a: [0] } };
    const record = parseRecord(JSON.stringify(raw));
    assert.deepEqual(record?.run, { a: [''], b: [] });
    assert.deepEqual(record?.texts, { a: [''] });
  });
});
