import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { callersUse, GUIDE, readContract, readInterfaces } from './bin/check-contract.mjs';
import { flowsDirectory, nextSteps, RELEASE_FILES, SETTINGS } from './lib/sync-next-steps.mjs';

const contract = readContract();
const interfaces = readInterfaces();
const call = (workflow, rest = '') => `jobs:\n  a:\n    uses: blinkbitcoin/shared-workflows/.github/workflows/${workflow}@v0\n${rest}`;

/** A consumer with these callers, holding `files` (paths under /app) and a non-empty directory for each of `dirs`. */
function consumer(callers, { files = [], dirs = [], fastlaneDirectory = 'fastlane' } = {}) {
  const list = Object.entries(callers).map(([name, text]) => ({ name, text }));
  return {
    root: '/app',
    fastlaneDirectory,
    callers: list,
    uses: callersUse(list),
    io: { exists: (file) => files.includes(path.relative('/app', file)), isNonEmptyDir: (dir) => dirs.includes(path.relative('/app', dir)) },
  };
}
const ALL_RELEASE = ['fastlane/Fastfile', 'Gemfile', ...RELEASE_FILES.map((file) => file.path)];
const steps = (given, { results = [], wroteMise = false } = {}) => nextSteps({ consumer: given, results, contract, interfaces, wroteMise });

test('an app with nothing left to do is told only to confirm with doctor and check-contract', () => {
  const given = consumer({ 'ci.yml': call('test-e2e.yml', '    secrets: inherit\n') }, { files: ALL_RELEASE, dirs: ['.maestro'] });
  assert.deepEqual(steps(given), ['confirm: pnpm exec doctor, then pnpm exec check-contract; both pass before the first push']);
});

test('mise install comes first when the run wrote .mise.toml', () => {
  const given = consumer({ 'ci.yml': call('test-e2e.yml') }, { files: ALL_RELEASE, dirs: ['.maestro'] });
  assert.match(steps(given, { wroteMise: true })[0], /^mise install: /);
});

test('the variables and secrets the callers read, by name with their files, never GITHUB_TOKEN', () => {
  const callers = {
    'a.yml': `${call('test-e2e.yml', '    with:\n      ios: ${{ vars.E2E_IOS }}\n    secrets: inherit\n')}\n# \${{ secrets.GITHUB_TOKEN }}\n`,
    'b.yml': call('test-e2e.yml', '    with:\n      x: ${{ vars.E2E_IOS }} ${{ vars.ALPHA }}\n    secrets:\n      consumer-token: ${{ secrets.TOKEN }}\n'),
  };
  const out = steps(consumer(callers, { files: ALL_RELEASE, dirs: ['.maestro'] }));
  assert.ok(out.includes('the repository variables the callers read, empty until set (Settings > Secrets and variables > Actions > Variables): ALPHA (b.yml), E2E_IOS (a.yml, b.yml)'), out.join('\n'));
  assert.ok(out.includes('the repository secrets the callers pass (Settings > Secrets and variables > Actions > Secrets): TOKEN (b.yml)'), out.join('\n'));
  assert.ok(!out.some((step) => step.startsWith('optional secrets')), 'inherit passes them all, and b.yml passes the only one');
});

test('the optional secrets a call does not pass are named; a required one, an unknown workflow and an unreadable call are not', () => {
  const callers = {
    'security.yml': call('check-security.yml', '    secrets:\n      OPENAI_API_KEY: ${{ secrets.OPENAI }}\n'),
    'unknown.yml': call('no-such.yml'),
    'unreadable.yml': call('check.yml', '    secrets: { consumer-token: x }\n'),
  };
  const faces = { workflows: { ...interfaces.workflows, 'check-security.yml': { ...interfaces.workflows['check-security.yml'], secrets: { ...interfaces.workflows['check-security.yml'].secrets, MUST: { required: true } } } } };
  const out = nextSteps({ consumer: consumer(callers, { files: ALL_RELEASE }), results: [], contract, interfaces: faces, wroteMise: false });
  const optional = out.find((step) => step.startsWith('optional secrets'));
  assert.equal(optional, `optional secrets the called workflows take and the callers do not pass, each described in its workflow's section of ${GUIDE}: ANTHROPIC_API_KEY (check-security.yml), consumer-token (check-security.yml)`);
});

test('each repository setting appears once a caller calls a workflow that needs it', () => {
  for (const setting of SETTINGS) {
    for (const workflow of setting.workflows) {
      const out = steps(consumer({ 'x.yml': call(workflow, '    secrets: inherit\n') }, { files: ALL_RELEASE, dirs: ['.maestro'] }));
      assert.ok(out.includes(`GitHub setting: ${setting.text} (${GUIDE}#${setting.guide})`), workflow);
    }
  }
  assert.ok(!steps(consumer({}, { files: ALL_RELEASE, dirs: ['.maestro'] })).some((step) => step.startsWith('GitHub setting')));
});

test("an empty flows directory is the contract row's fix when a caller runs E2E, and 'E2E is off' when none does", () => {
  const row = contract.requirements.find((req) => req.kind === 'dir-nonempty');
  const failing = steps(consumer({ 'ci.yml': call('test-e2e.yml') }, { files: ALL_RELEASE }), { results: [{ req: row, level: 'fail' }, { req: row, level: 'ok' }] });
  assert.ok(failing.includes(`.maestro/ is empty: ${row.fix} (${GUIDE}#${row.guide})`));
  assert.ok(!failing.some((step) => step.startsWith('E2E is off')));
  const off = steps(consumer({ 'ci.yml': call('check.yml') }, { files: ALL_RELEASE }));
  assert.ok(off.some((step) => step.startsWith('E2E is off: no caller runs it while .maestro/ holds no Maestro flow')));
  assert.ok(!steps(consumer({ 'ci.yml': call('check.yml') }, { files: ALL_RELEASE, dirs: ['.maestro'] })).some((step) => step.startsWith('E2E is off')), 'a flow there: E2E is the app\'s call');
  assert.equal(flowsDirectory(contract), '.maestro');
});

test('the release files the app lacks, grouped by the guide section that shows them, the Fastfile under the callers\' fastlane-directory', () => {
  const given = consumer({ 'ci.yml': call('test-e2e.yml') }, { files: ['Gemfile', '.github/workflows/cd-beta.yml'], dirs: ['.maestro'], fastlaneDirectory: 'mobile/fastlane' });
  const release = steps(given).find((step) => step.startsWith('to release'));
  assert.ok(release.includes(`mobile/fastlane/Fastfile (${GUIDE}#the-five-fastfile-contract-variables)`), release);
  assert.ok(release.includes(`.github/workflows/cd-release.yml, release-please-config.json, .release-please-manifest.json (${GUIDE}#pr-releaseyml)`), release);
  assert.ok(!release.includes('Gemfile') && !release.includes('cd-beta.yml'), 'the files there are not named');
  assert.ok(release.endsWith(`then the store-release plugin (${GUIDE}#the-store-release-plugin)`));
});

test('every consumer guide section a step links to is a heading of the guide', () => {
  const guide = readFileSync(new URL('../../docs/consumer-guide.md', import.meta.url), 'utf8');
  const anchors = new Set(
    [...guide.matchAll(/^#+ (.+)$/gm)].map(([, heading]) =>
      heading
        .toLowerCase()
        .replace(/[^a-z0-9 -]/g, '')
        .replaceAll(' ', '-'),
    ),
  );
  const linked = [...SETTINGS, ...RELEASE_FILES].map((each) => each.guide).concat('consumer-ciyml', 'the-store-release-plugin');
  for (const anchor of linked) assert.ok(anchors.has(anchor), anchor);
});
