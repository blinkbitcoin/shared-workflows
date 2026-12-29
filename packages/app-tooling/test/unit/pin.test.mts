import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  callerPins,
  gitFor,
  isCommit,
  linkedDeps,
  linkSpec,
  locksAt,
  pinProblems,
  pinsIn,
  refFromRemote,
  sharedDeps,
  specFor,
  tarballFor,
  workflowsPin,
} from '../../src/lib/pin.mts';

const SHA = 'a'.repeat(40);
const OTHER = 'b'.repeat(40);
const call = (sha = SHA, comment = ' # v1.2.3') =>
  `jobs:\n  code:\n    uses: blinkbitcoin/shared-workflows/.github/workflows/check.yml@${sha}${comment}\n`;
const callers = (...texts: string[]) => texts.map((text, i) => ({ name: `ci-${i}.yml`, text }));
const pkgAt = (sha: string, dir = '/packages/app-tooling') => ({
  devDependencies: { '@blinkbitcoin/app-tooling': specFor(sha, dir), typescript: '^6.0.0' },
});
const lockAt = (sha: string, dir = '/packages/app-tooling') => `    version: ${tarballFor(sha, dir)}\n`;
// What pnpm writes for a package with peer dependencies: the tarball, then a peer hash.
const PEER = '(5dfd4c12eb1b14f8f0fa10ac317d7ad0)';
const peerLockAt = (sha: string, dir = '/packages/app-tooling') => `    version: ${tarballFor(sha, dir)}${PEER}\n`;

test('pinsIn reads each shared call with its line, workflow, ref and comment', () => {
  const text = `name: CI\n${call()}    other:\n    uses: actions/checkout@v7\n    uses: blinkbitcoin/shared-workflows/.github/workflows/test-unit.yml@${OTHER}\n`;
  assert.deepEqual(pinsIn(text), [
    { line: 4, workflow: 'check.yml', ref: SHA, comment: 'v1.2.3' },
    { line: 7, workflow: 'test-unit.yml', ref: OTHER, comment: '' },
  ]);
});

test('workflowsPin returns the one commit every call is on', () => {
  assert.deepEqual(workflowsPin(callers(call(), call())), { pin: SHA, problems: [] });
});

test('workflowsPin says when nothing calls shared-workflows', () => {
  assert.deepEqual(workflowsPin(callers('name: CI\n')), {
    pin: null,
    problems: ['no workflow calls shared-workflows'],
  });
});

// A tag or a branch moves on GitHub's side, so CI would run whatever it points
// at that day while the packages stay on their commit: two versions, unseen.
test('workflowsPin refuses a tag, a branch or a short SHA, naming every call on it once', () => {
  for (const ref of ['v0', 'v0.30', 'v0.30.0', 'main', 'abc1234']) {
    assert.deepEqual(workflowsPin(callers(call(ref, ''), call(ref, ' # v0.30.0'))), {
      pin: null,
      problems: [
        `ci-0.yml:3, ci-1.yml:3 pin shared-workflows at ${ref}, which is not a full commit SHA: pin the full commit SHA of a release, with its # vX.Y.Z beside it`,
      ],
    });
  }
});

test('workflowsPin names each ref that is not a full commit SHA apart, and still checks the commits', () => {
  assert.deepEqual(workflowsPin(callers(call('v0'), call(SHA, ''), call('main'), call('v0'))), {
    pin: null,
    problems: [
      'ci-0.yml:3, ci-3.yml:3 pin shared-workflows at v0, which is not a full commit SHA: pin the full commit SHA of a release, with its # vX.Y.Z beside it',
      'ci-2.yml:3 pins shared-workflows at main, which is not a full commit SHA: pin the full commit SHA of a release, with its # vX.Y.Z beside it',
      'ci-1.yml:3 has no "# vX.Y.Z" beside its pin',
      `the calls pin 3 refs (v0, ${SHA}, main): CI would test one and CD run another`,
    ],
  });
});

test('workflowsPin rejects a SHA with no version beside it', () => {
  assert.deepEqual(workflowsPin(callers(call(SHA, ''))), {
    pin: null,
    problems: ['ci-0.yml:3 has no "# vX.Y.Z" beside its pin'],
  });
});

test('workflowsPin rejects calls on two commits', () => {
  const { pin, problems } = workflowsPin(callers(call(SHA), call(OTHER)));
  assert.equal(pin, null);
  assert.match(problems[0] as string, /the calls pin 2 refs \(a{40}, b{40}\)/);
});

test('sharedDeps finds this family in either dependency field, and nothing else', () => {
  const pkg = {
    dependencies: { '@blinkbitcoin/expo-runtime': specFor(SHA, '/packages/expo-runtime'), react: '19.0.0' },
    devDependencies: { '@blinkbitcoin/app-tooling': 'github:blinkbitcoin/shared-workflows#main', jest: 1 },
  };
  assert.deepEqual(sharedDeps(pkg), [
    {
      name: '@blinkbitcoin/expo-runtime',
      field: 'dependencies',
      spec: specFor(SHA, '/packages/expo-runtime'),
      commit: SHA,
      dir: '/packages/expo-runtime',
    },
    {
      name: '@blinkbitcoin/app-tooling',
      field: 'devDependencies',
      spec: 'github:blinkbitcoin/shared-workflows#main',
      commit: null,
      dir: null,
    },
  ]);
  assert.deepEqual(sharedDeps(null), []);
  assert.deepEqual(sharedDeps({}), []);
});

test('pinProblems is empty when calls, package.json and the lockfile agree', () => {
  assert.deepEqual(pinProblems({ callers: callers(call()), pkg: pkgAt(SHA), lockfile: lockAt(SHA) }), []);
});

test('pinProblems reports the calls first and stops there', () => {
  assert.deepEqual(pinProblems({ callers: callers('name: CI\n'), pkg: pkgAt(OTHER), lockfile: '' }), [
    'no workflow calls shared-workflows',
  ]);
});

test('pinProblems names a package at another commit, and the command that fixes it', () => {
  assert.deepEqual(pinProblems({ callers: callers(call()), pkg: pkgAt(OTHER), lockfile: lockAt(OTHER) }), [
    `package.json takes @blinkbitcoin/app-tooling at ${OTHER}, but the workflows pin ${SHA}: run \`pnpm exec fix-tooling-pin\``,
  ]);
});

test('pinProblems names a lockfile that was not refreshed', () => {
  assert.deepEqual(pinProblems({ callers: callers(call()), pkg: pkgAt(SHA), lockfile: lockAt(OTHER) }), [
    `pnpm-lock.yaml does not resolve @blinkbitcoin/app-tooling at ${SHA}: run \`pnpm exec fix-tooling-pin\``,
  ]);
});

test('pinProblems accepts the lockfile entry pnpm writes with a peer suffix', () => {
  assert.deepEqual(pinProblems({ callers: callers(call()), pkg: pkgAt(SHA), lockfile: peerLockAt(SHA) }), []);
});

test('pinProblems still names a peer-suffixed lockfile entry at another commit', () => {
  assert.deepEqual(pinProblems({ callers: callers(call()), pkg: pkgAt(SHA), lockfile: peerLockAt(OTHER) }), [
    `pnpm-lock.yaml does not resolve @blinkbitcoin/app-tooling at ${SHA}: run \`pnpm exec fix-tooling-pin\``,
  ]);
});

test('pinProblems still names a peer-suffixed lockfile entry at another path', () => {
  assert.deepEqual(
    pinProblems({ callers: callers(call()), pkg: pkgAt(SHA), lockfile: peerLockAt(SHA, '/packages/expo-runtime') }),
    [`pnpm-lock.yaml does not resolve @blinkbitcoin/app-tooling at ${SHA}: run \`pnpm exec fix-tooling-pin\``],
  );
});

// What pnpm 12 writes when codeload.github.com does not answer its HEAD in time
// (measured: five to ten seconds, whatever its fetch timeout): the same commit,
// resolved through git, kept on every later `pnpm install`.
const gitLockAt = (sha: string, dir = '/packages/app-tooling', suffix = PEER) =>
  `    version: ${gitFor(sha, dir)}${suffix}\n`;

test('gitFor is the git form pnpm writes for the package in dir at commit', () => {
  assert.equal(
    gitFor(SHA, '/packages/app-tooling'),
    `git+https://github.com/blinkbitcoin/shared-workflows.git#${SHA}&path:/packages/app-tooling`,
  );
});

test('pinProblems names a lockfile that took the pin through git, and the command that takes the tarball again', () => {
  const said = `pnpm-lock.yaml takes @blinkbitcoin/app-tooling at ${SHA} through git (git+https://github.com/blinkbitcoin/shared-workflows.git), not as codeload's tarball: pnpm does that when codeload.github.com does not answer its check in time, and keeps it on every later install, fix-tooling-pin's included; run \`pnpm update @blinkbitcoin/app-tooling\` to take the tarball again`;
  for (const suffix of ['', PEER, '(eslint@9.39.5(supports-color@8.1.1))(typescript@6.0.3)(typescript@7.1.0-beta)']) {
    assert.deepEqual(
      pinProblems({
        callers: callers(call()),
        pkg: pkgAt(SHA),
        lockfile: gitLockAt(SHA, '/packages/app-tooling', suffix),
      }),
      [said],
      suffix,
    );
  }
});

test('pinProblems names a git entry at another commit or path as not resolving the pin', () => {
  for (const lockfile of [
    gitLockAt(OTHER),
    gitLockAt(SHA, '/packages/expo-runtime'),
    gitLockAt(SHA, '/packages/app-tooling', '-extra'),
  ]) {
    assert.deepEqual(pinProblems({ callers: callers(call()), pkg: pkgAt(SHA), lockfile }), [
      `pnpm-lock.yaml does not resolve @blinkbitcoin/app-tooling at ${SHA}: run \`pnpm exec fix-tooling-pin\``,
    ]);
  }
});

test('locksAt takes the tarball alone or with peer suffixes, and nothing else after it', () => {
  const tarball = tarballFor(SHA, '/packages/app-tooling');
  assert.equal(locksAt(`    version: ${tarball}\n`, SHA, '/packages/app-tooling'), true);
  assert.equal(locksAt(`    version: ${tarball}${PEER}\n`, SHA, '/packages/app-tooling'), true);
  assert.equal(
    locksAt(`    version: ${tarball}(react@19.0.0)(typescript@6.0.2)\n`, SHA, '/packages/app-tooling'),
    true,
  );
  assert.equal(locksAt(`    version: ${tarball}-extra\n`, SHA, '/packages/app-tooling'), false);
  assert.equal(locksAt(`    version: ${tarball}${PEER}-extra\n`, SHA, '/packages/app-tooling'), false);
  assert.equal(locksAt(`    version: ${tarball}()\n`, SHA, '/packages/app-tooling'), false);
  assert.equal(locksAt(`    version: ${tarball}${PEER}`, SHA, '/packages/app-tooling'), false);
  assert.equal(locksAt(`    version: ${tarball.replace('.com', 'Xcom')}\n`, SHA, '/packages/app-tooling'), false);
  assert.equal(
    locksAt(`    version: ${tarballFor(OTHER, '/packages/app-tooling')}${PEER}\n`, SHA, '/packages/app-tooling'),
    false,
  );
});

// What pnpm 12 writes when it does not hash the peers (no peersSuffixMaxLength):
// the importer line of blink-terminal-app's lockfile, the commit replaced.
const NESTED =
  '(eslint@8.57.1(supports-color@8.1.1))(jest@29.7.0(@types/node@26.1.1)(supports-color@8.1.1))(typescript@5.9.3)';

test('locksAt takes nested peer suffixes, pinning the commit exactly', () => {
  const tarball = tarballFor(SHA, '/packages/app-tooling');
  const at = (suffix: string) => locksAt(`    version: ${tarball}${suffix}\n`, SHA, '/packages/app-tooling');
  assert.equal(at(NESTED), true);
  assert.equal(at('(a@1(b@2(c@3)))'), true);
  assert.equal(at(`${NESTED}${PEER}`), true);
  assert.equal(at('(eslint@8.57.1(supports-color@8.1.1)'), false);
  assert.equal(at('(eslint@8.57.1)supports-color@8.1.1)'), false);
  assert.equal(at('(eslint@8.57.1())'), false);
  assert.equal(at(`${NESTED}-extra`), false);
  assert.equal(at('(eslint@8.57.1 (x))'), false);
  assert.equal(
    locksAt(`    version: ${tarballFor(OTHER, '/packages/app-tooling')}${NESTED}\n`, SHA, '/packages/app-tooling'),
    false,
  );
  assert.equal(
    locksAt(
      `    version: ${tarballFor(SHA.slice(0, 39), '/packages/app-tooling')}${NESTED}\n`,
      SHA,
      '/packages/app-tooling',
    ),
    false,
  );
});

test('locksAt finds the matching line among others for the same tarball', () => {
  const tarball = tarballFor(SHA, '/packages/app-tooling');
  assert.equal(
    locksAt(`    version: ${tarball}-extra\n    version: ${tarball}${NESTED}\n`, SHA, '/packages/app-tooling'),
    true,
  );
});

test('pinProblems accepts a lockfile with nested peer suffixes at the pin', () => {
  const lockfile = `    version: ${tarballFor(SHA, '/packages/app-tooling')}${NESTED}\n`;
  assert.deepEqual(pinProblems({ callers: callers(call()), pkg: pkgAt(SHA), lockfile }), []);
});

test('pinProblems names a spec that is not the pinned github form', () => {
  const pkg = { devDependencies: { '@blinkbitcoin/app-tooling': 'github:blinkbitcoin/shared-workflows#main' } };
  assert.deepEqual(pinProblems({ callers: callers(call()), pkg, lockfile: null }), [
    'package.json takes @blinkbitcoin/app-tooling as github:blinkbitcoin/shared-workflows#main, not github:blinkbitcoin/shared-workflows#<sha>&path:/packages/<name>',
  ]);
});

test('pinProblems skips the lockfile when there is none', () => {
  assert.deepEqual(pinProblems({ callers: callers(call()), pkg: pkgAt(SHA), lockfile: null }), []);
});

test('pinProblems names a tag pin and checks no package against it', () => {
  assert.deepEqual(pinProblems({ callers: callers(call('v0', '')), pkg: pkgAt(OTHER), lockfile: '' }), [
    'ci-0.yml:3 pins shared-workflows at v0, which is not a full commit SHA: pin the full commit SHA of a release, with its # vX.Y.Z beside it',
  ]);
});

test('isCommit tells a full SHA from a tag or a short SHA', () => {
  assert.equal(isCommit(SHA), true);
  assert.equal(isCommit('v0'), false);
  assert.equal(isCommit('abc1234'), false);
});

test('refFromRemote finds the commit of a tag, an annotated tag or a branch, and the newest release tag on it', () => {
  const C = 'c'.repeat(40);
  const listing = [
    `${SHA}\trefs/heads/main`,
    `${OTHER}\trefs/tags/v0`,
    `${C}\trefs/tags/v0.30.0`,
    `${C}\trefs/tags/v0.30.0^{}`,
    `${OTHER}\trefs/tags/v0.31.0`,
    `${OTHER}\trefs/tags/v0.9.0`,
    `${OTHER}\trefs/tags/app-tooling-v0.12.0`,
    `${'d'.repeat(40)}\trefs/tags/v0.29.0`,
    `${C}\trefs/tags/v0.29.0^{}`,
    '',
  ].join('\n');
  assert.deepEqual(
    refFromRemote(listing, 'v0'),
    { commit: OTHER, version: 'v0.31.0' },
    'the highest of two, by number',
  );
  assert.deepEqual(refFromRemote(listing, 'v0.29.0'), { commit: C, version: 'v0.30.0' }, 'peeled to its commit');
  assert.deepEqual(refFromRemote(listing, 'main'), { commit: SHA, version: null });
  assert.deepEqual(refFromRemote(listing, C), { commit: C, version: 'v0.30.0' }, 'a SHA as it is');
  assert.deepEqual(refFromRemote(listing, 'e'.repeat(40)), { commit: 'e'.repeat(40), version: null });
  assert.equal(refFromRemote(listing, 'nope'), null);
});

test("linkSpec is link: and the path, and linkedDeps finds this family's linked packages in either field", () => {
  assert.equal(linkSpec('/clone/packages/app-tooling'), 'link:/clone/packages/app-tooling');
  const pkg = {
    dependencies: {
      '@blinkbitcoin/a': 'link:/x/a',
      left: 'link:/x/left',
      '@blinkbitcoin/b': '^1.0.0',
      '@blinkbitcoin/c': 3,
    },
    devDependencies: { '@blinkbitcoin/app-tooling': 'link:/x/app-tooling' },
  };
  assert.deepEqual(linkedDeps(pkg), [
    { name: '@blinkbitcoin/a', field: 'dependencies', spec: 'link:/x/a' },
    { name: '@blinkbitcoin/app-tooling', field: 'devDependencies', spec: 'link:/x/app-tooling' },
  ]);
  assert.deepEqual(linkedDeps(null), []);
});

test('pinProblems fails on a link, whether the workflows pin a commit, a tag or nothing, and names the fix; a tag is its own problem too', () => {
  const pkg = { devDependencies: { '@blinkbitcoin/app-tooling': 'link:/clone/packages/app-tooling' } };
  const message =
    'package.json takes @blinkbitcoin/app-tooling as link:/clone/packages/app-tooling, a local clone that exists on one machine only: run `pnpm exec sync-tooling` without --from to pin a shared-workflows commit';
  assert.deepEqual(pinProblems({ callers: callers(call()), pkg, lockfile: null }), [message]);
  assert.deepEqual(pinProblems({ callers: callers(call('v0', '')), pkg, lockfile: null }), [
    message,
    'ci-0.yml:3 pins shared-workflows at v0, which is not a full commit SHA: pin the full commit SHA of a release, with its # vX.Y.Z beside it',
  ]);
  assert.deepEqual(pinProblems({ callers: [], pkg, lockfile: null }), [message, 'no workflow calls shared-workflows']);
});

test('callerPins names the file of each call, in caller and file order', () => {
  assert.deepEqual(callerPins(callers(call(), 'name: CI\n', call('v0', ''))), [
    { line: 3, workflow: 'check.yml', ref: SHA, comment: 'v1.2.3', file: 'ci-0.yml' },
    { line: 3, workflow: 'check.yml', ref: 'v0', comment: '', file: 'ci-2.yml' },
  ]);
});

test('a link into a clone whose path names blinkbitcoin/shared-workflows is a link only: one problem, the link fix', () => {
  const spec = 'link:/home/me/src/github.com/blinkbitcoin/shared-workflows/packages/app-tooling';
  const pkg = { devDependencies: { '@blinkbitcoin/app-tooling': spec } };
  assert.deepEqual(sharedDeps(pkg), []);
  assert.deepEqual(pinProblems({ callers: callers(call()), pkg, lockfile: null }), [
    `package.json takes @blinkbitcoin/app-tooling as ${spec}, a local clone that exists on one machine only: run \`pnpm exec sync-tooling\` without --from to pin a shared-workflows commit`,
  ]);
});

test('pinsIn and pinProblems read a uses: value in double or single quotes as they read a bare one', () => {
  const quoted = (q: string, comment = ' # v1.2.3') =>
    `jobs:\n  code:\n    uses: ${q}blinkbitcoin/shared-workflows/.github/workflows/check.yml@${SHA}${q}${comment}\n`;
  for (const q of ['"', "'"]) {
    assert.deepEqual(pinsIn(quoted(q)), [{ line: 3, workflow: 'check.yml', ref: SHA, comment: 'v1.2.3' }], q);
    assert.deepEqual(
      pinsIn(quoted(q, '')),
      [{ line: 3, workflow: 'check.yml', ref: SHA, comment: '' }],
      `${q} with no comment`,
    );
    assert.deepEqual(
      workflowsPin(callers(quoted(q), call())),
      { pin: SHA, problems: [] },
      `${q} beside a bare call is one pin`,
    );
    assert.deepEqual(pinProblems({ callers: callers(quoted(q)), pkg: pkgAt(SHA), lockfile: lockAt(SHA) }), [], q);
    assert.deepEqual(pinProblems({ callers: callers(quoted(q)), pkg: pkgAt(OTHER), lockfile: null }), [
      `package.json takes @blinkbitcoin/app-tooling at ${OTHER}, but the workflows pin ${SHA}: run \`pnpm exec fix-tooling-pin\``,
    ]);
  }
  // Quotes that do not match are no value GitHub Actions takes, so no pin.
  assert.deepEqual(pinsIn(`    uses: "blinkbitcoin/shared-workflows/.github/workflows/check.yml@${SHA}'\n`), []);
});
