import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import {
  type Consumer,
  callersUse,
  type Finding,
  GUIDE,
  type Requirement,
  type RequirementOf,
  readContract,
  readInterfaces,
  type WorkflowInterface,
} from '../../src/bin/check-contract.mts';
import { flowsDirectory, nextSteps, RELEASE_FILES, SETTINGS } from '../../src/lib/sync-next-steps.mts';

const contract = readContract();
const interfaces = readInterfaces();
const call = (workflow: string, rest = '') =>
  `jobs:\n  a:\n    uses: blinkbitcoin/shared-workflows/.github/workflows/${workflow}@v0\n${rest}`;

/** A consumer with these callers, holding `files` (paths under /app) and a non-empty directory for each of `dirs`. */
function consumer(
  callers: Record<string, string>,
  {
    files = [],
    dirs = [],
    fastlaneDirectory = 'fastlane',
  }: { files?: string[]; dirs?: string[]; fastlaneDirectory?: string } = {},
): Consumer {
  const list = Object.entries(callers).map(([name, text]) => ({ name, text }));
  return {
    root: '/app',
    fastlaneDirectory,
    callers: list,
    uses: callersUse(list),
    io: {
      exists: (file: string) => files.includes(path.relative('/app', file)),
      isNonEmptyDir: (dir: string) => dirs.includes(path.relative('/app', dir)),
    },
  } as unknown as Consumer;
}
const ALL_RELEASE = ['fastlane/Fastfile', 'Gemfile', ...RELEASE_FILES.map((file) => file.path)];
const steps = (
  given: Consumer,
  { results = [], wroteMise = false }: { results?: Finding<Requirement>[]; wroteMise?: boolean } = {},
) => nextSteps({ consumer: given, results, contract, interfaces, wroteMise });

test('an app with nothing left to do is told only to confirm with doctor and check-contract', () => {
  const given = consumer(
    { 'ci.yml': call('test-e2e.yml', '    secrets: inherit\n') },
    { files: ALL_RELEASE, dirs: ['.maestro'] },
  );
  assert.deepEqual(steps(given), [
    'confirm: pnpm exec doctor, then pnpm exec check-contract; both pass before the first push',
  ]);
});

test('mise install comes first when the run wrote .mise.toml', () => {
  const given = consumer({ 'ci.yml': call('test-e2e.yml') }, { files: ALL_RELEASE, dirs: ['.maestro'] });
  assert.match(steps(given, { wroteMise: true })[0] as string, /^mise install: /);
});

test('the variables and secrets each caller reads, one per line under its file, ci.yml first, required or optional by interfaces.json, never GITHUB_TOKEN', () => {
  const callers = {
    'b.yml': call(
      'publish-internal.yml',
      "    with:\n      ios-bundle-id: ${{ vars.IOS_BUNDLE_ID }}\n      ios-scheme: ${{ vars.SCHEME || 'App' }}\n      x: ${{ vars.ALPHA }}\n    secrets:\n      consumer-token: ${{ secrets.TOKEN }}\n      MUST: ${{ secrets.MUST }}\n",
    ),
    'ci.yml': `${call('test-e2e.yml', '    with:\n      ios: ${{ vars.E2E_IOS }}\n    secrets: inherit\n')}\n# \${{ secrets.GITHUB_TOKEN }}\n`,
    'quiet.yml': call('check.yml'),
    'unknown.yml': call('no-such.yml', '    with:\n      a: ${{ vars.ODD }}\n'),
    'unreadable.yml':
      call('publish-internal.yml', '    with: { ios-bundle-id: x }\n    secrets:\n      MUST: ${{ secrets.MUST }}\n') +
      '# ${{ vars.IOS_BUNDLE_ID }}\n',
  };
  const face = interfaces.workflows['publish-internal.yml'];
  const faces = {
    workflows: {
      ...interfaces.workflows,
      'publish-internal.yml': {
        ...face,
        secrets: { ...face?.secrets, MUST: { required: true } },
      } as WorkflowInterface,
    },
  };
  const out = nextSteps({
    consumer: consumer(callers, { files: ALL_RELEASE, dirs: ['.maestro'] }),
    results: [],
    contract,
    interfaces: faces,
    wroteMise: false,
  });
  const step = out.find((each) => each.startsWith('the repository variables and secrets each caller reads'));
  assert.deepEqual(step?.split('\n').slice(1), [
    '     ci.yml (no secret)',
    '       variable E2E_IOS: optional',
    '     b.yml',
    '       variable ALPHA: optional',
    '       variable IOS_BUNDLE_ID: required',
    '       variable SCHEME: optional',
    '       secret MUST: required',
    '       secret TOKEN: optional',
    '     unknown.yml (no secret)',
    '       variable ODD: optional',
    '     unreadable.yml',
    '       variable IOS_BUNDLE_ID: optional',
    '       secret MUST: optional',
  ]);
  assert.ok(
    !steps(consumer({ 'quiet.yml': call('check.yml') }, { files: ALL_RELEASE, dirs: ['.maestro'] })).some((each) =>
      each.startsWith('the repository variables'),
    ),
    'no step when nothing is read',
  );
});

test("the shared ci.yml starters read no secret, as the README's first green run says", () => {
  for (const stack of ['expo', 'bare']) {
    const text = readFileSync(new URL(`../../sync/files/${stack}/workflows/ci.yml`, import.meta.url), 'utf8');
    assert.ok(!/\bsecrets\.(?!GITHUB_TOKEN\b)/.test(text), stack);
  }
});

test('the optional secrets a call does not pass are named; a required one, an unknown workflow and an unreadable call are not', () => {
  const callers = {
    'security.yml': call('check-security.yml', '    secrets:\n      OPENAI_API_KEY: ${{ secrets.OPENAI }}\n'),
    'unknown.yml': call('no-such.yml'),
    'unreadable.yml': call('check.yml', '    secrets: { consumer-token: x }\n'),
  };
  const faces = {
    workflows: {
      ...interfaces.workflows,
      'check-security.yml': {
        ...interfaces.workflows['check-security.yml'],
        secrets: { ...interfaces.workflows['check-security.yml']?.secrets, MUST: { required: true } },
      } as WorkflowInterface,
    },
  };
  const out = nextSteps({
    consumer: consumer(callers, { files: ALL_RELEASE }),
    results: [],
    contract,
    interfaces: faces,
    wroteMise: false,
  });
  const optional = out.find((step) => step.startsWith('optional secrets'));
  assert.equal(
    optional,
    `optional secrets the called workflows take and the callers do not pass, each described in its workflow's section of ${GUIDE}:\n     ANTHROPIC_API_KEY (check-security.yml)\n     consumer-token (check-security.yml)`,
  );
});

test('each repository setting appears once a caller calls a workflow that needs it', () => {
  for (const setting of SETTINGS) {
    for (const workflow of setting.workflows) {
      const out = steps(
        consumer({ 'x.yml': call(workflow, '    secrets: inherit\n') }, { files: ALL_RELEASE, dirs: ['.maestro'] }),
      );
      assert.ok(out.includes(`GitHub setting: ${setting.text} (${GUIDE}#${setting.guide})`), workflow);
    }
  }
  assert.ok(
    !steps(consumer({}, { files: ALL_RELEASE, dirs: ['.maestro'] })).some((step) => step.startsWith('GitHub setting')),
  );
});

test("an empty flows directory is the contract row's fix when a caller runs E2E, and 'E2E is off' when none does", () => {
  const row = contract.requirements.find((req) => req.kind === 'dir-nonempty') as RequirementOf<'dir-nonempty'>;
  const failing = steps(consumer({ 'ci.yml': call('test-e2e.yml') }, { files: ALL_RELEASE }), {
    results: [
      { req: row, level: 'fail', reason: 'no flow' },
      { req: row, level: 'ok' },
    ],
  });
  assert.ok(failing.includes(`.maestro/ is empty: ${row.fix} (${GUIDE}#${row.guide})`));
  assert.ok(!failing.some((step) => step.startsWith('E2E is off')));
  const off = steps(consumer({ 'ci.yml': call('check.yml') }, { files: ALL_RELEASE }));
  assert.ok(off.some((step) => step.startsWith('E2E is off: no caller runs it while .maestro/ holds no Maestro flow')));
  assert.ok(
    !steps(consumer({ 'ci.yml': call('check.yml') }, { files: ALL_RELEASE, dirs: ['.maestro'] })).some((step) =>
      step.startsWith('E2E is off'),
    ),
    "a flow there: E2E is the app's call",
  );
  assert.equal(flowsDirectory(contract), '.maestro');
});

test("the release files the app lacks, grouped by the guide section that shows them, the Fastfile under the callers' fastlane-directory", () => {
  const given = consumer(
    { 'ci.yml': call('test-e2e.yml') },
    { files: ['Gemfile', '.github/workflows/cd-beta.yml'], dirs: ['.maestro'], fastlaneDirectory: 'mobile/fastlane' },
  );
  const release = steps(given).find((step) => step.startsWith('to release')) as string;
  assert.ok(release.includes(`mobile/fastlane/Fastfile (${GUIDE}#the-five-fastfile-contract-variables)`), release);
  assert.ok(
    release.includes(
      `.github/workflows/cd-release.yml, release-please-config.json, .release-please-manifest.json (${GUIDE}#pr-releaseyml)`,
    ),
    release,
  );
  assert.ok(!release.includes('Gemfile') && !release.includes('cd-beta.yml'), 'the files there are not named');
  assert.ok(release.endsWith(`then the store-release plugin (${GUIDE}#the-store-release-plugin)`));
});

test('every consumer guide section a step links to is a heading of the guide', () => {
  const guide = readFileSync(new URL('../../../../docs/consumer-guide.md', import.meta.url), 'utf8');
  const anchors = new Set(
    [...guide.matchAll(/^#+ (.+)$/gm)].map(([, heading]) =>
      (heading as string)
        .toLowerCase()
        .replace(/[^a-z0-9 -]/g, '')
        .replaceAll(' ', '-'),
    ),
  );
  const linked = [...SETTINGS, ...RELEASE_FILES]
    .map((each) => each.guide)
    .concat('consumer-ciyml', 'the-store-release-plugin');
  for (const anchor of linked) assert.ok(anchors.has(anchor), anchor);
});

test('a package linked to a local clone is the first step: unlink it before the merge', () => {
  const given = {
    ...consumer(
      { 'ci.yml': call('test-e2e.yml', '    secrets: inherit\n') },
      { files: ALL_RELEASE, dirs: ['.maestro'] },
    ),
    pkg: { devDependencies: { '@blinkbitcoin/app-tooling': 'link:/clone/packages/app-tooling' } },
  };
  const [first] = steps(given);
  assert.match(
    first as string,
    /^@blinkbitcoin\/app-tooling is linked to \/clone\/packages\/app-tooling, for trying it before a release: before this is merged, run sync-tooling without --from/,
  );
});
