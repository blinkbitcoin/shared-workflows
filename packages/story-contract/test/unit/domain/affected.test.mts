import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  affectedStories,
  type ChangeKind,
  type FileChange,
} from '../../../src/domain/affected.mts';

const story = (name: string) => ({ name, test: `stories/${name}.story.spec.tsx` });
const STORIES = [story('send-001'), story('map-001')];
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
    kind = 'functions',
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
const outside = (path: string) => `${path} changed outside its functions`;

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
    assert.deepEqual(affected([changed('pnpm.ts')], { kind: 'nothing' }), []);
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
  });

  it('takes every story for a file that changed in what it does as it loads', () => {
    const kind = 'code';
    assert.deepEqual(affected([changed('app/send.tsx')], { kind }), outside('app/send.tsx'));
    assert.deepEqual(affected([changed('app/colors.ts')], { kind }), outside('app/colors.ts'));
  });

  it('takes every story for a file that came or went: which one loads it now is in no record', () => {
    const others = [changed('app/map.tsx'), changed('app/home.tsx')];
    assert.deepEqual(affected([changed('app/new.tsx', null), ...others]), 'app/new.tsx is new');
    assert.deepEqual(
      affected([...others, changed('app/send.tsx', 'a', null)]),
      'app/send.tsx is gone',
    );
  });

  it('never minds documentation, the unit tests and what the app says no story reads', () => {
    assert.deepEqual(
      affected(
        [
          changed('README.md'),
          changed('docs/map.svg'),
          changed('app/send.spec.tsx'),
          changed('app/__tests__/helper.ts'),
          changed('app/images.d.ts', null),
          changed('ios/Podfile'),
        ],
        { ignore: ['ios/**'] },
      ),
      [],
    );
  });

  it('minds any of those that a story is recorded to run', () => {
    const run = { 'send-001': ['app/__tests__/backend.ts'], 'map-001': ['ios/names.ts'] };
    assert.deepEqual(affected([changed('app/__tests__/backend.ts')], { run }), ['send-001']);
    assert.deepEqual(affected([changed('ios/names.ts')], { run, ignore: ['ios/**'] }), ['map-001']);
  });
});
