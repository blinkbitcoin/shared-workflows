import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  affectedStories,
  type ChangeKind,
  type FileChange,
} from '../../../src/domain/affected.mts';

const story = (name: string, ...texts: string[]) => ({
  name,
  test: `stories/${name}.story.spec.tsx`,
  texts,
});
const STORIES = [story('send-001', 'Send', 'Amount to pay'), story('map-001', 'Map')];
const RUN = {
  'send-001': ['app/home.tsx', 'app/send.tsx'],
  'map-001': ['app/home.tsx', 'app/map.tsx'],
};

const changed = (path: string, before: string | null = 'a', after: string | null = 'b') => ({
  path,
  before,
  after,
});

const affected = (
  changes: readonly FileChange[],
  {
    kind = { kind: 'code' },
    ignore = [],
    run = RUN,
  }: {
    kind?: ChangeKind;
    ignore?: readonly string[];
    run?: Readonly<Record<string, readonly string[]>>;
  } = {},
): readonly string[] | string => {
  const result = affectedStories(changes, { stories: STORIES, run, ignore }, () => kind);
  return result.kind === 'every' ? result.why : [...result.names];
};

const why = (path: string) => `${path} changed, and no story is recorded to run it`;
const text = (...phrases: string[]): ChangeKind => ({ kind: 'texts', phrases });

describe('affectedStories', () => {
  it('takes the stories that ran the file, and no other', () => {
    assert.deepEqual(affected([changed('app/send.tsx')]), ['send-001']);
    assert.deepEqual(affected([changed('app/home.tsx')]), ['send-001', 'map-001']);
  });

  it('takes the stories of every changed file', () => {
    assert.deepEqual(affected([changed('app/send.tsx'), changed('app/map.tsx')]), [
      'send-001',
      'map-001',
    ]);
  });

  it('takes none when nothing changed, or nothing that runs', () => {
    assert.deepEqual(affected([]), []);
    assert.deepEqual(affected([changed('pnpm.ts')], { kind: { kind: 'nothing' } }), []);
  });

  it('takes a story nothing is recorded of, whatever changed', () => {
    assert.deepEqual(affected([], { run: { 'map-001': [] } }), ['send-001']);
  });

  it('takes a story whose own test changed', () => {
    assert.deepEqual(affected([changed('stories/map-001.story.spec.tsx')]), ['map-001']);
  });

  it('takes every story for a file none is recorded to run, and says which', () => {
    assert.deepEqual(affected([changed('pnpm-lock.yaml')]), why('pnpm-lock.yaml'));
    assert.deepEqual(
      affected([changed('app/send.tsx'), changed('app/colors.ts')]),
      why('app/colors.ts'),
    );
    assert.deepEqual(affected([changed('app/colors.ts', 'a', null)]), why('app/colors.ts'));
    assert.deepEqual(affected([changed('patches/a.patch', null)]), why('patches/a.patch'));
  });

  it('judges a new module by what loads it, which changed too', () => {
    assert.deepEqual(affected([changed('app/new.tsx', null), changed('app/map.tsx')]), ['map-001']);
  });

  it('takes the stories that name a changed text, whole or in part', () => {
    assert.deepEqual(affected([changed('en.ts')], { kind: text('send') }), ['send-001']);
    assert.deepEqual(affected([changed('en.ts')], { kind: text('Pay', 'Amount') }), ['send-001']);
    assert.deepEqual(affected([changed('en.ts')], { kind: text('The map is open') }), ['map-001']);
    assert.deepEqual(affected([changed('en.ts')], { kind: text('Settings') }), []);
  });

  it('never minds documentation, the unit tests and what the app says no story reads', () => {
    assert.deepEqual(
      affected(
        [
          changed('README.md'),
          changed('docs/map.svg'),
          changed('app/send.spec.tsx'),
          changed('app/__tests__/helper.ts'),
          changed('ios/Podfile'),
        ],
        { ignore: ['ios/**'] },
      ),
      [],
    );
  });
});
