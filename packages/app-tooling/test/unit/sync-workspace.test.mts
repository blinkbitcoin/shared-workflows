import assert from 'node:assert/strict';
import { test } from 'node:test';
import { WORKSPACE, workspaceWithBuilds } from '../../src/lib/sync-workspace.mts';

const NAMES = ['@parcel/watcher', 'lefthook'];

test('with no pnpm-workspace.yaml, or an empty one, it writes the allowBuilds map, quoting a scoped name', () => {
  const want = "allowBuilds:\n  '@parcel/watcher': true\n  lefthook: true\n";
  assert.deepEqual(workspaceWithBuilds(null, NAMES), { text: want, added: NAMES, manual: null });
  assert.deepEqual(workspaceWithBuilds('\n', NAMES).text, want);
  assert.equal(WORKSPACE, 'pnpm-workspace.yaml');
});

test('nothing to allow changes nothing', () => {
  assert.deepEqual(workspaceWithBuilds(null, []), { text: null, added: [], manual: null });
});

test('a file without allowBuilds keeps every line and gets the map at its end; onlyBuiltDependencies stays as it is', () => {
  const text = 'minimumReleaseAge: 1440\nonlyBuiltDependencies:\n  - esbuild\n';
  assert.equal(workspaceWithBuilds(text, ['lefthook']).text, `${text}allowBuilds:\n  lefthook: true\n`);
});

test("an existing map keeps the app's entries, a false and comments included, and gets the missing ones after its last entry, at its indent", () => {
  const text =
    'packages:\n  - app\nallowBuilds: # decided\n    # esbuild builds its binary\n    esbuild: true\n\n    "lefthook": false\n# next\nauditConfig: {}\n';
  const out = workspaceWithBuilds(text, NAMES);
  assert.deepEqual(out.added, ['@parcel/watcher']);
  assert.equal(
    out.text,
    'packages:\n  - app\nallowBuilds: # decided\n    # esbuild builds its binary\n    esbuild: true\n\n    "lefthook": false\n    \'@parcel/watcher\': true\n# next\nauditConfig: {}\n',
  );
  assert.deepEqual(
    workspaceWithBuilds(out.text, NAMES),
    { text: null, added: [], manual: null },
    'run again, nothing to add',
  );
});

test('an empty map gets the entries at two spaces', () => {
  assert.equal(
    workspaceWithBuilds('allowBuilds:\nother: 1', ['lefthook']).text,
    'allowBuilds:\n  lefthook: true\nother: 1\n',
  );
});

test('an inline map is a step for a human naming the missing entries, and none when it holds them', () => {
  assert.deepEqual(workspaceWithBuilds('allowBuilds: { lefthook: true }\n', NAMES), {
    text: null,
    added: [],
    manual:
      "pnpm-workspace.yaml writes allowBuilds inline: add '@parcel/watcher': true to it by hand, or pnpm refuses the install",
  });
  assert.deepEqual(
    workspaceWithBuilds("allowBuilds: { lefthook: true, '@parcel/watcher': true }\n", NAMES).manual,
    null,
  );
});
