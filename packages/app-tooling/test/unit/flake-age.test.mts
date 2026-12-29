// lib/flake-age.mts: the inputs of a flake.lock and how far each lags.
// Covered: a release line read from a ref (prefix, suffix, none); the root
// inputs as pins (another root name, follows left out, a non-github or
// unlocked input skipped, an input without a ref named by its commit); a
// branch input against its newest commit out of the cooldown (moved and
// stale, moved and young, the same commit, an older commit, no commit, no
// ref so the default branch, a commit without a date); a release branch
// against higher ones (the highest out of the cooldown, one inside it
// passed over, other names and lower lines ignored, a young line falling
// back to its branch, none newer, a comparison without a merge base).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { flakePins, flakeVerdict, type LockedFlakePin, releaseLine } from '../../src/lib/flake-age.mts';

const NOW = Date.parse('2026-12-01T12:00:00Z');
const DAY = 86_400_000;
const daysAgo = (days: number) => new Date(NOW - days * DAY).toISOString();
const API = 'https://api.github.com/repos/NixOS/nixpkgs';
const commit = (sha: string, age: number) => ({ sha, commit: { committer: { date: daysAgo(age) } } });
const branchPoint = (age: number) => ({ merge_base_commit: commit('f'.repeat(40), age) });
const commits = (ref: string, list: unknown[]) => ({
  [`${API}/commits?sha=${encodeURIComponent(ref)}&until=${daysAgo(7)}&per_page=1`]: list,
});

/** A pin as flakePins makes it: locked `lockedAge` days ago at a commit of `a`s. */
const pin = (ref: string | undefined, lockedAge: number): LockedFlakePin => ({
  file: 'flake.lock',
  source: 'flake',
  kind: 'dev',
  name: 'nixpkgs',
  repository: 'NixOS/nixpkgs',
  ref,
  rev: 'a'.repeat(40),
  lockedDate: new Date(daysAgo(lockedAge)),
  version: { text: ref as string },
});

/** flakeVerdict over a table of answers, with the URLs it asked for. */
async function verdict(input: LockedFlakePin, routes: Record<string, unknown>) {
  const calls: string[] = [];
  const get = async (url: string, what: string) => {
    calls.push(url);
    if (!(url in routes)) throw new Error(`unexpected ${url} (${what})`);
    return routes[url];
  };
  return { result: await flakeVerdict(input, { get, now: NOW, limitDays: 90, cooldownDays: 7 }), calls };
}

test('a release line is read from a ref with a version in it, its prefix and suffix kept', () => {
  assert.deepEqual(releaseLine('nixos-25.05'), { prefix: 'nixos-', major: 25, minor: 5, suffix: '' });
  assert.deepEqual(releaseLine('nixpkgs-25.05-darwin'), { prefix: 'nixpkgs-', major: 25, minor: 5, suffix: '-darwin' });
  assert.deepEqual(releaseLine('25.11'), { prefix: '', major: 25, minor: 11, suffix: '' });
  assert.equal(releaseLine('nixos-unstable'), null);
  assert.equal(releaseLine(undefined), null);
});

test("the flake's own inputs are pins; follows are left out, and an input without github dates is skipped", () => {
  const lock = {
    root: 'top',
    nodes: {
      top: { inputs: { nixpkgs: 'n', utils: 'u', local: 'l', ghost: 'missing', same: ['nixpkgs'] } },
      n: {
        locked: { type: 'github', owner: 'NixOS', repo: 'nixpkgs', rev: 'a'.repeat(40), lastModified: 1_700_000_000 },
        original: { ref: 'nixos-unstable' },
      },
      u: {
        locked: {
          type: 'github',
          owner: 'numtide',
          repo: 'flake-utils',
          rev: 'b'.repeat(40),
          lastModified: 1_600_000_000,
        },
        original: {},
      },
      l: { locked: { type: 'git', url: 'https://example.com/x.git' } },
    },
  };
  assert.deepEqual(flakePins(lock, 'flake.lock'), [
    {
      source: 'flake',
      file: 'flake.lock',
      kind: 'dev',
      name: 'nixpkgs',
      repository: 'NixOS/nixpkgs',
      ref: 'nixos-unstable',
      rev: 'a'.repeat(40),
      lockedDate: new Date(1_700_000_000_000),
      version: { text: 'nixos-unstable' },
    },
    {
      source: 'flake',
      file: 'flake.lock',
      kind: 'dev',
      name: 'utils',
      repository: 'numtide/flake-utils',
      ref: undefined,
      rev: 'b'.repeat(40),
      lockedDate: new Date(1_600_000_000_000),
      version: { text: 'bbbbbbb' },
    },
    {
      source: 'flake',
      file: 'flake.lock',
      kind: 'dev',
      name: 'local',
      skip: 'a git input has no release dates to read; only github inputs are checked',
    },
    {
      source: 'flake',
      file: 'flake.lock',
      kind: 'dev',
      name: 'ghost',
      skip: 'a unlocked input has no release dates to read; only github inputs are checked',
    },
  ]);
  assert.deepEqual(flakePins({}, 'flake.lock'), [], 'no nodes, no root: nothing');
  assert.deepEqual(flakePins({ nodes: { root: {} } }, 'flake.lock'), [], 'a root without inputs: nothing');
});

test('a branch input is stale once its branch has moved past the cooldown and the lock is past the limit', async () => {
  const stale = await verdict(pin('nixos-unstable', 135), commits('nixos-unstable', [commit('c'.repeat(40), 8)]));
  assert.deepEqual(stale.result, {
    pinnedDate: new Date(daysAgo(135)),
    pinnedText: 'nixos-unstable@aaaaaaa',
    age: 135,
    newest: { version: { text: 'nixos-unstable@ccccccc' }, date: new Date(daysAgo(8)) },
    stale: true,
  });
  const young = await verdict(pin('nixos-unstable', 30), commits('nixos-unstable', [commit('c'.repeat(40), 8)]));
  assert.equal(young.result.stale, false, 'moved, but the lock is within the limit');
  assert.equal(young.result.newest?.version.text, 'nixos-unstable@ccccccc');
  const same = await verdict(
    pin('nixos-unstable', 135),
    commits('nixos-unstable', [{ ...commit('a'.repeat(40), 135) }]),
  );
  assert.deepEqual(
    [same.result.newest, same.result.stale],
    [null, false],
    'the newest commit out of the cooldown is the locked one',
  );
  const older = await verdict(pin('nixos-unstable', 135), commits('nixos-unstable', [commit('c'.repeat(40), 140)]));
  assert.deepEqual(
    [older.result.newest, older.result.stale],
    [null, false],
    'a commit older than the lock is not newer',
  );
  const none = await verdict(pin('nixos-unstable', 135), commits('nixos-unstable', []));
  assert.deepEqual([none.result.newest, none.result.stale], [null, false], 'no commit out of the cooldown');
});

test('an input without a ref follows the default branch, and a commit without a date is an error', async () => {
  const input = { ...pin(undefined, 100), version: { text: 'aaaaaaa' } };
  const { result, calls } = await verdict(input, {
    [API]: { default_branch: 'master' },
    ...commits('master', [commit('c'.repeat(40), 10)]),
  });
  assert.equal(result.pinnedText, 'master@aaaaaaa');
  assert.equal(result.stale, true);
  assert.equal(calls[0], API);
  await assert.rejects(
    verdict(pin('nixos-unstable', 100), commits('nixos-unstable', [{ sha: 'c'.repeat(40), commit: {} }])),
    {
      message: 'registry error: the commits of nixos-unstable in NixOS/nixpkgs has no date',
    },
  );
});

test('a release branch is stale against the highest newer one out of the cooldown, dated by where each branched', async () => {
  const routes = {
    [API]: { default_branch: 'master' },
    [`${API}/git/matching-refs/heads/nixos-`]: [
      { ref: 'refs/heads/nixos-24.11' },
      { ref: 'refs/heads/nixos-25.11' },
      { ref: 'refs/heads/nixos-26.05' },
      { ref: 'refs/heads/nixos-26.11' },
      { ref: 'refs/heads/nixos-25.11-small' },
      { ref: 'refs/heads/nixos-unstable' },
    ],
    [`${API}/compare/master...nixos-26.11?per_page=1`]: branchPoint(1),
    [`${API}/compare/master...nixos-26.05?per_page=1`]: branchPoint(3),
    [`${API}/compare/master...nixos-25.11?per_page=1`]: branchPoint(200),
    [`${API}/compare/master...nixos-25.05?per_page=1`]: branchPoint(380),
  };
  const { result, calls } = await verdict(pin('nixos-25.05', 30), routes);
  assert.deepEqual(result, {
    pinnedDate: new Date(daysAgo(380)),
    pinnedText: 'nixos-25.05',
    age: 380,
    newest: { version: { text: 'nixos-25.11' }, date: new Date(daysAgo(200)) },
    stale: true,
  });
  assert.equal(calls.filter((url) => url === API).length, 1, 'the default branch is read once');
  assert.deepEqual(
    calls.filter((url) => url.includes('/compare/')).map((url) => url.split('...')[1]),
    ['nixos-26.11?per_page=1', 'nixos-26.05?per_page=1', 'nixos-25.11?per_page=1', 'nixos-25.05?per_page=1'],
    'the newer lines are tried highest first, minor before minor within a major, then the pin dated',
  );
  assert.ok(
    !calls.some((url) => url.includes('24.11') || url.includes('-small')),
    'a lower line and another name are never dated',
  );
});

test('a release line within its limit, or the newest, is held to its branch instead', async () => {
  const young = {
    [API]: { default_branch: 'master' },
    [`${API}/git/matching-refs/heads/nixos-`]: [{ ref: 'refs/heads/nixos-26.05' }],
    [`${API}/compare/master...nixos-26.05?per_page=1`]: branchPoint(20),
    [`${API}/compare/master...nixos-25.11?per_page=1`]: branchPoint(60),
    ...commits('nixos-25.11', [commit('c'.repeat(40), 10)]),
  };
  const line = await verdict(pin('nixos-25.11', 100), young);
  assert.deepEqual(
    [line.result.pinnedText, line.result.stale],
    ['nixos-25.11@aaaaaaa', true],
    'its line is young, but its lock is not',
  );
  const inside = await verdict(pin('nixos-25.11', 100), {
    ...young,
    [`${API}/compare/master...nixos-26.05?per_page=1`]: branchPoint(3),
  });
  assert.equal(inside.result.pinnedText, 'nixos-25.11@aaaaaaa', 'the only newer line is inside its cooldown');
  const newest = await verdict(pin('25.11', 10), {
    [`${API}/git/matching-refs/heads/`]: [{ ref: 'refs/heads/25.05' }],
    ...commits('25.11', []),
  });
  assert.deepEqual(
    [newest.result.pinnedText, newest.result.stale],
    ['25.11@aaaaaaa', false],
    'no higher line: only its branch counts',
  );
});

test('a comparison without a merge base is an error naming the branch', async () => {
  const routes = {
    [API]: { default_branch: 'master' },
    [`${API}/git/matching-refs/heads/nixos-`]: [{ ref: 'refs/heads/nixos-25.11' }],
    [`${API}/compare/master...nixos-25.11?per_page=1`]: {},
  };
  await assert.rejects(verdict(pin('nixos-25.05', 10), routes), {
    message: 'registry error: where nixos-25.11 branched in NixOS/nixpkgs has no date',
  });
});
