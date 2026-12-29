import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';

// lefthook itself (pinned in .mise.toml) prints the configuration it would
// run, `extends` applied: `lefthook dump`. So the comparison below is the real
// merge, not a model of it.
const PACKAGE = path.join(import.meta.dirname, '..', '..');
const FIXTURES = path.join(PACKAGE, 'test/fixtures', 'template', 'lefthook');
const scratch = mkdtempSync(path.join(tmpdir(), 'app-tooling-lefthook-'));
after(() => rmSync(scratch, { recursive: true, force: true }));

/** A git repository holding `config` as its lefthook.yml, this package installed. */
function repository(name: string, config: string | { file: string }) {
  const dir = path.join(scratch, name);
  mkdirSync(path.join(dir, 'node_modules', '@blinkbitcoin'), { recursive: true });
  symlinkSync(PACKAGE, path.join(dir, 'node_modules', '@blinkbitcoin', 'app-tooling'));
  execFileSync('git', ['init', '-q'], { cwd: dir });
  if (typeof config === 'string') writeFileSync(path.join(dir, 'lefthook.yml'), config);
  else copyFileSync(config.file, path.join(dir, 'lefthook.yml'));
  return dir;
}

/** One command of a hook. */
interface Command {
  glob?: string[];
  run?: string;
  skip?: unknown;
}

/** What `lefthook dump` prints, as far as these tests read it. */
interface Hooks {
  extends?: string[];
  'pre-commit': { commands: Record<string, Command> & { oxlint: Command; biome: Command } };
  'pre-push': { commands: Record<string, Command> & { unit: Command } };
  [key: string]: unknown;
}

const dump = (dir: string): Hooks =>
  JSON.parse(execFileSync('lefthook', ['dump', '--format', 'json'], { cwd: dir, encoding: 'utf8' }));

test("the template's future lefthook.yml runs today's hooks", () => {
  const today = dump(repository('today', { file: path.join(FIXTURES, 'today.yml') }));
  const { extends: extended, ...future } = dump(repository('future', { file: path.join(FIXTURES, 'future.yml') }));
  assert.deepEqual(extended, ['node_modules/@blinkbitcoin/app-tooling/presets/lefthook.yml']);
  // The preset widens two globs (no directory in them); everything else is today's.
  const OXLINT_GLOB = ['*.{js,jsx,mjs,cjs,ts,tsx,mts,cts}'];
  const BIOME_GLOB = ['*.{js,jsx,mjs,cjs,ts,tsx,mts,cts,json,graphql}'];
  const { commands } = future['pre-commit'];
  assert.deepEqual(commands.oxlint.glob, OXLINT_GLOB);
  assert.deepEqual(commands.biome.glob, BIOME_GLOB);
  commands.oxlint.glob = today['pre-commit'].commands.oxlint.glob;
  commands.biome.glob = today['pre-commit'].commands.biome.glob;
  // And the unit tests run through the package's hook, which runs every test
  // where today's command failed: a first push, with no origin/main yet.
  const { unit } = future['pre-push'].commands;
  assert.equal(unit.run, 'bash node_modules/@blinkbitcoin/app-tooling/hooks/test-changed.sh');
  assert.ok(existsSync(path.join(PACKAGE, 'hooks', 'test-changed.sh')), 'the package ships the hook');
  unit.run = today['pre-push'].commands.unit.run;
  assert.deepStrictEqual(future, today);
});

test('no pre-commit glob in the preset names a directory, so a layout cannot creep back in', () => {
  const { future } = { future: dump(repository('layout', { file: path.join(FIXTURES, 'future.yml') })) };
  const globs = Object.values(future['pre-commit'].commands).flatMap((command) => command.glob ?? []);
  assert.ok(globs.length > 0, 'the commands name globs');
  for (const glob of globs) assert.ok(!glob.includes('/'), `${glob} names a directory`);
});

test("the shared file wins over an app's key, and an app can still add one or switch a command off", () => {
  const config = dump(
    repository(
      'override',
      [
        'extends:',
        '  - node_modules/@blinkbitcoin/app-tooling/presets/lefthook.yml',
        'pre-commit:',
        '  commands:',
        '    oxlint:',
        "      glob: 'app/**'",
        '      skip: true',
        '',
      ].join('\n'),
    ),
  );
  const { oxlint } = config['pre-commit'].commands;
  assert.deepEqual(oxlint.glob, ['*.{js,jsx,mjs,cjs,ts,tsx,mts,cts}'], 'the shared glob wins');
  assert.equal(oxlint.skip, true, "the app's skip is kept");
});
