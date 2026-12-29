import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { type FixToolingPinEffects, main, parseArgs, readCallers } from '../../src/bin/fix-tooling-pin.mts';
import { gitFor, specFor, tarballFor } from '../../src/lib/pin.mts';

const BIN = fileURLToPath(new URL('../../src/bin/fix-tooling-pin.mts', import.meta.url));
const SHA = 'c'.repeat(40);
const OLD = 'd'.repeat(40);
const dirs: string[] = [];
after(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

/** A consumer checkout: workflow files, a package.json and a lockfile. */
function consumer({
  workflows = { 'ci.yml': callAt(SHA) },
  pkg = pkgAt(OLD),
  lockfile = lockAt(OLD),
}: {
  workflows?: Record<string, string>;
  pkg?: object | null;
  lockfile?: string | null;
} = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'fix-tooling-pin-'));
  dirs.push(root);
  mkdirSync(path.join(root, '.github', 'workflows'), { recursive: true });
  for (const [name, text] of Object.entries(workflows))
    writeFileSync(path.join(root, '.github', 'workflows', name), text);
  if (pkg !== null) writeFileSync(path.join(root, 'package.json'), `${JSON.stringify(pkg, null, 2)}\n`);
  if (lockfile !== null) writeFileSync(path.join(root, 'pnpm-lock.yaml'), lockfile);
  return root;
}
function callAt(sha: string) {
  return `jobs:\n  code:\n    uses: blinkbitcoin/shared-workflows/.github/workflows/check.yml@${sha} # v1.0.0\n`;
}
function pkgAt(sha: string) {
  return {
    name: 'app',
    dependencies: { '@blinkbitcoin/expo-runtime': specFor(sha, '/packages/expo-runtime') },
    devDependencies: { '@blinkbitcoin/app-tooling': specFor(sha, '/packages/app-tooling'), typescript: '^6.0.0' },
  };
}
function lockAt(sha: string) {
  return ['/packages/expo-runtime', '/packages/app-tooling']
    .map((dir) => `    version: ${tarballFor(sha, dir)}\n`)
    .join('');
}
/**
 * An io that records what it was told and, as `pnpm install`, writes
 * `lockfile`; a command whose arguments include `fails` throws, as
 * execFileSync does on a non-zero exit.
 */
function io(root: string, lockfile?: string, { fails = null }: { fails?: string | null } = {}) {
  const out: { log: string[]; error: string[]; exec: [string, string[], string][] } = { log: [], error: [], exec: [] };
  const options: FixToolingPinEffects = {
    cwd: root,
    log: (line) => out.log.push(line),
    error: (line) => out.error.push(line),
    exec: (cmd, args, opts) => {
      out.exec.push([cmd, args, opts.cwd]);
      if (fails && args.includes(fails)) throw new Error(`Command failed: ${cmd} ${args.join(' ')}`);
      if (lockfile !== undefined) writeFileSync(path.join(root, 'pnpm-lock.yaml'), lockfile);
    },
  };
  return { out, options };
}

test('moves every package of this family to the workflows pin, relocks, and says so', () => {
  const root = consumer();
  const { out, options } = io(root, lockAt(SHA));
  assert.equal(main([], options), 0);
  const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.equal(pkg.devDependencies['@blinkbitcoin/app-tooling'], specFor(SHA, '/packages/app-tooling'));
  assert.equal(pkg.dependencies['@blinkbitcoin/expo-runtime'], specFor(SHA, '/packages/expo-runtime'));
  assert.equal(pkg.devDependencies.typescript, '^6.0.0');
  // sync-tooling runs from the package the install just put in place, so it is
  // the new commit's versions and scripts that come in.
  assert.deepEqual(out.exec, [
    ['pnpm', ['install'], root],
    ['pnpm', ['exec', 'sync-tooling', '--root', root], root],
  ]);
  assert.deepEqual(out.log, [`@blinkbitcoin/expo-runtime, @blinkbitcoin/app-tooling at the workflows pin, ${SHA}`]);
  assert.deepEqual(out.error, []);
});

test('passes when the install writes the peer suffix pnpm adds for peer dependencies', () => {
  const root = consumer();
  const suffixed = lockAt(SHA).replaceAll('\n', '(5dfd4c12eb1b14f8f0fa10ac317d7ad0)\n');
  const { out, options } = io(root, suffixed);
  assert.equal(main([], options), 0);
  assert.deepEqual(out.error, []);
});

test('--root works on another directory', () => {
  const root = consumer();
  const { options } = io(root, lockAt(SHA));
  assert.equal(main(['--root', root], { ...options, cwd: '/' }), 0);
});

test('fails with a fix, not a stack trace, when pnpm install fails', () => {
  const root = consumer();
  const { out, options } = io(root, lockAt(SHA), { fails: 'install' });
  assert.equal(main([], options), 1);
  assert.equal(out.error.length, 1);
  assert.match(out.error[0] as string, /^pnpm install failed at the new pin: .*run fix-tooling-pin again/);
  assert.deepEqual(
    out.exec.map(([, args]) => args),
    [['install']],
  );
});

test('fails, naming sync-tooling, when sync-tooling fails at the new pin', () => {
  const root = consumer();
  const { out, options } = io(root, lockAt(SHA), { fails: 'sync-tooling' });
  assert.equal(main([], options), 1);
  assert.deepEqual(out.error, ['sync-tooling failed at the new pin: see its output above']);
  assert.deepEqual(out.log, []);
});

test('fails when the install leaves the lockfile behind', () => {
  const root = consumer();
  const { out, options } = io(root, lockAt(OLD));
  assert.equal(main([], options), 1);
  assert.match(out.error[0] as string, /pnpm-lock\.yaml does not resolve @blinkbitcoin\/expo-runtime/);
});

// pnpm 12 resolves the spec through git, with no error, when codeload does not
// answer its HEAD in time; a second fix-tooling-pin keeps that entry, so the
// failure names `pnpm update` and not fix-tooling-pin itself.
test('fails naming pnpm update when the install took the pin through git, not the tarball', () => {
  const root = consumer();
  const throughGit = lockAt(SHA).replace(
    tarballFor(SHA, '/packages/app-tooling'),
    gitFor(SHA, '/packages/app-tooling'),
  );
  const { out, options } = io(root, throughGit);
  assert.equal(main([], options), 1);
  assert.deepEqual(out.error, [
    `pnpm-lock.yaml takes @blinkbitcoin/app-tooling at ${SHA} through git (git+https://github.com/blinkbitcoin/shared-workflows.git), not as codeload's tarball: pnpm does that when codeload.github.com does not answer its check in time, and keeps it on every later install, fix-tooling-pin's included; run \`pnpm update @blinkbitcoin/app-tooling\` to take the tarball again`,
  ]);
  assert.deepEqual(out.log, []);
});

test('refuses to guess when the workflows pin no single commit, and changes nothing', () => {
  const root = consumer({ workflows: { 'a.yml': callAt(SHA), 'b.yml': callAt(OLD) } });
  const { out, options } = io(root);
  assert.equal(main([], options), 1);
  assert.match(out.error[0] as string, /the calls pin 2 refs/);
  assert.deepEqual(out.exec, []);
});

test('refuses a tag, naming the call and the fix', () => {
  const root = consumer({
    workflows: { 'ci.yml': 'jobs:\n  a:\n    uses: blinkbitcoin/shared-workflows/.github/workflows/check.yml@v0\n' },
  });
  const { out, options } = io(root);
  assert.equal(main([], options), 1);
  assert.equal(
    out.error[0],
    'ci.yml:3 pins shared-workflows at v0, which is not a full commit SHA: pin the full commit SHA of a release, with its # vX.Y.Z beside it',
  );
  assert.deepEqual(out.exec, []);
});

test('fails without a package.json', () => {
  const root = consumer({ pkg: null });
  const { out, options } = io(root);
  assert.equal(main([], options), 1);
  assert.deepEqual(out.error, [`no package.json in ${root}`]);
});

test('fails when package.json takes nothing from this family in the pinned form', () => {
  const root = consumer({
    pkg: { devDependencies: { '@blinkbitcoin/app-tooling': 'github:blinkbitcoin/shared-workflows#main' } },
  });
  const { out, options } = io(root);
  assert.equal(main([], options), 1);
  assert.match(out.error[0] as string, /takes no package from shared-workflows/);
  assert.deepEqual(out.exec, []);
});

test('a bad argument is a usage error', () => {
  const { out, options } = io('/nowhere');
  assert.equal(main(['--nope'], options), 2);
  assert.deepEqual(out.error, ['usage: fix-tooling-pin [--root DIR]']);
});

test('parseArgs defaults to the working directory and resolves --root against it', () => {
  assert.deepEqual(parseArgs([], '/work'), { root: '/work' });
  assert.deepEqual(parseArgs(['--root', 'app'], '/work'), { root: path.resolve('/work', 'app') });
  assert.ok(parseArgs(['--root'], '/work').error);
});

test('readCallers reads .yml and .yaml in name order, and nothing without a workflows directory', () => {
  const root = consumer({ workflows: { 'b.yaml': 'b', 'a.yml': 'a', 'notes.md': 'x' } });
  assert.deepEqual(readCallers(root), [
    { name: 'a.yml', text: 'a' },
    { name: 'b.yaml', text: 'b' },
  ]);
  assert.deepEqual(readCallers(path.join(root, 'missing')), []);
});

test('runs as a program', () => {
  const root = consumer({ workflows: { 'ci.yml': 'name: CI\n' } });
  const result = spawnSync(process.execPath, [BIN, '--root', root], { encoding: 'utf8' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /no workflow calls shared-workflows/);
});

test('main answers --help with its usage on stdout and exit 0, before anything else', async () => {
  const out: string[] = [];
  const err: string[] = [];
  const code = await main(['--help'], {
    log: (line) => out.push(line),
    error: (line) => err.push(line),
    exec: () => assert.fail('--help ran something'),
  });
  assert.equal(code, 0);
  assert.match(out.join(''), /^ +fix-tooling-pin(?: |$)/m);
  assert.deepEqual(err, []);
});

test('a uses: value in double or single quotes is the same pin, and nothing in the workflow file is rewritten', () => {
  for (const q of ['"', "'"]) {
    const ci = `jobs:\n  code:\n    uses: ${q}blinkbitcoin/shared-workflows/.github/workflows/check.yml@${SHA}${q} # v1.0.0\n`;
    const root = consumer({ workflows: { 'ci.yml': ci, 'pr-title.yml': callAt(SHA) } });
    const { out, options } = io(root, lockAt(SHA));
    assert.equal(main([], options), 0, q);
    assert.deepEqual(out.error, [], q);
    assert.equal(
      JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).devDependencies['@blinkbitcoin/app-tooling'],
      specFor(SHA, '/packages/app-tooling'),
    );
    assert.equal(readFileSync(path.join(root, '.github', 'workflows', 'ci.yml'), 'utf8'), ci, 'its quotes stay');
  }
});
