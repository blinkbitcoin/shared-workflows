import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import { test } from 'node:test';
import type { MetroConfigLike } from '../../src/expo/metro.mts';
import { stubModules } from '../fixtures/stubs/register.mjs';

// expo/metro-config is the app's; here it is a stand-in whose getDefaultConfig
// returns a fresh configuration per call, shaped by two globals a case sets.
stubModules({ 'expo/metro-config': 'expo-metro-config.cjs' });

const { webResolveRequest, withSharedMetroConfig, workflowsBlock, worktreeBlock } = await import(
  '../../src/expo/metro.mts'
);

const require = createRequire(import.meta.url);
const TODAY = require.resolve('../fixtures/template/metro/today.cjs');
const FUTURE = require.resolve('../fixtures/template/metro/future.cjs');

// Both files sit in the same directory, so `__dirname` - the project root -
// is the same for the two, as it is for the template before and after.
/** A resolver as these cases write one: it answers with what it was asked. */
type Resolve = (context: unknown, name: string, platform: string) => unknown;

/** What the stand-in's getDefaultConfig is told to return. */
interface Defaults {
  blockList?: RegExp[];
  resolveRequest?: Resolve;
}

/** A Metro configuration, as far as these tests read it. */
interface Loaded {
  projectRoot: string;
  resolver: { blockList: RegExp[]; assetExts: string[]; resolveRequest: Resolve };
}

function load(file: string, { blockList, resolveRequest }: Defaults = {}): Loaded {
  const globals = globalThis as { metroDefaultBlockList?: RegExp[]; metroDefaultResolveRequest?: Resolve };
  globals.metroDefaultBlockList = blockList;
  globals.metroDefaultResolveRequest = resolveRequest;
  delete require.cache[file];
  return require(file);
}

// What a resolver does is its behaviour, so the two are compared on the calls
// that matter: tslib on web, tslib on a native platform, anything else on web.
function resolutions(config: Loaded) {
  const seen: unknown[] = [];
  const context = {
    resolveRequest: (_context: unknown, name: string, platform: string) => seen.push(['context', name, platform]),
  };
  for (const [name, platform] of [
    ['tslib', 'web'],
    ['tslib', 'ios'],
    ['react', 'web'],
  ] as const) {
    config.resolver.resolveRequest(context, name, platform);
  }
  return seen;
}

const CASES: [string, Defaults][] = [
  ['with no default block list or resolver', {}],
  [
    'with a default block list and resolver of its own',
    {
      blockList: [/\.expo\/types/],
      resolveRequest: (_context, name, platform) => ['default', name, platform],
    },
  ],
];
for (const [label, defaults] of CASES) {
  test(`the template's future metro.config.js produces today's configuration, ${label}`, () => {
    const today = load(TODAY, defaults);
    const future = load(FUTURE, defaults);
    assert.deepStrictEqual(future.resolver.blockList, today.resolver.blockList);
    assert.deepStrictEqual(future.resolver.assetExts, today.resolver.assetExts);
    assert.deepStrictEqual(future.projectRoot, today.projectRoot);
    if (defaults.resolveRequest) {
      for (const [name, platform] of [
        ['tslib', 'web'],
        ['tslib', 'ios'],
        ['react', 'web'],
      ] as const) {
        assert.deepStrictEqual(
          future.resolver.resolveRequest({}, name, platform),
          today.resolver.resolveRequest({}, name, platform),
        );
      }
    } else {
      assert.deepStrictEqual(resolutions(future), resolutions(today));
    }
  });
}

test('web resolves tslib to its ES module build, and leaves everything else alone', () => {
  const resolve = webResolveRequest(
    (_context: unknown, name: string, platform: string | null) => `${platform}:${name}`,
  );
  assert.equal(resolve({}, 'tslib', 'web'), 'web:tslib/tslib.es6.mjs');
  assert.equal(resolve({}, 'tslib', 'android'), 'android:tslib');
  assert.equal(resolve({}, 'rxjs', 'web'), 'web:rxjs');
});

test('without a default resolver it falls back to the one Metro passes in the context', () => {
  const resolve = webResolveRequest(undefined);
  const context = { resolveRequest: (_context: unknown, name: string) => `context:${name}` };
  assert.equal(resolve(context, 'tslib', 'web'), 'context:tslib/tslib.es6.mjs');
});

test('the worktree block matches relative and anchored paths, never a worktree of its own root', () => {
  const root = path.join(path.sep, 'repo');
  const block = worktreeBlock(root);
  assert.ok(block.test('.claude/worktrees/topic/src/index.ts'), 'project-relative');
  assert.ok(block.test(path.join(root, '.claude', 'worktrees')), 'the directory itself');
  assert.ok(block.test(path.join(root, '.claude', 'worktrees', 'topic', 'index.ts')), 'absolute under this root');
  assert.ok(!block.test(path.join(root, 'src', '.claude', 'worktrees', 'x')), 'not anchored elsewhere');
  const worktree = path.join(root, '.claude', 'worktrees', 'topic');
  assert.ok(!worktreeBlock(worktree).test(path.join(worktree, 'src', 'index.ts')), "a worktree's own files");
  assert.ok(worktreeBlock('/a.b').test('/a.b/.claude/worktrees'), 'the root is escaped');
  assert.ok(!worktreeBlock('/a.b').test('/axb/.claude/worktrees'), 'a dot in the root is literal');
});

test('the .workflows block matches relative and anchored paths, never a checkout of its own root', () => {
  const root = path.join(path.sep, 'repo');
  const block = workflowsBlock(root);
  assert.ok(block.test('.workflows/packages/app-tooling/index.mjs'), 'project-relative');
  assert.ok(block.test(path.join(root, '.workflows')), 'the directory itself');
  assert.ok(block.test(path.join(root, '.workflows', 'scripts', 'a.sh')), 'absolute under this root');
  assert.ok(!block.test(path.join(root, 'src', '.workflows', 'x')), 'not anchored elsewhere');
  assert.ok(!block.test(path.join(root, '.workflows-notes', 'a.ts')), 'ends at a separator');
  const nested = path.join(root, '.workflows', 'consumer');
  assert.ok(!workflowsBlock(nested).test(path.join(nested, 'src', 'index.ts')), "a nested checkout's own files");
  assert.ok(!workflowsBlock('/a.b').test('/axb/.workflows'), 'a dot in the root is literal');
});

test('a single default block list pattern is kept alongside the worktree and .workflows blocks', () => {
  const config = { projectRoot: '/repo', resolver: { blockList: /existing/ as RegExp | RegExp[], assetExts: [] } };
  withSharedMetroConfig(config);
  assert.deepEqual(config.resolver.blockList, [/existing/, worktreeBlock('/repo'), workflowsBlock('/repo')]);
});

test('an app with no web target gets the two blocks and nothing else', () => {
  const resolveRequest = () => 'default';
  const config: MetroConfigLike = { projectRoot: '/repo', resolver: { assetExts: ['png'], resolveRequest } };
  assert.equal(withSharedMetroConfig(config, { web: false }), config);
  assert.deepEqual(config.resolver.blockList, [worktreeBlock('/repo'), workflowsBlock('/repo')]);
  assert.deepEqual(config.resolver.assetExts, ['png']);
  assert.equal(config.resolver.resolveRequest, resolveRequest);
});

test('the web fixes add the wasm asset extension and wrap the resolver', () => {
  const config = withSharedMetroConfig<MetroConfigLike>({ projectRoot: '/repo', resolver: { assetExts: ['png'] } });
  assert.deepEqual(config.resolver.assetExts, ['png', 'wasm']);
  assert.equal(typeof config.resolver.resolveRequest, 'function');
});
