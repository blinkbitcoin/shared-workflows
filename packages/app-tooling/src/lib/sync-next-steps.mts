// What is left for a human once sync-tooling has run, read off the app as the
// run left it: the callers it now has, the contract's rows and the reusable
// workflows' interfaces (interfaces.json). Nothing here is a list of what an
// app usually needs; each step is there because something in the app asks
// for it, and goes once that thing is done.
import path from 'node:path';
import {
  type Caller,
  type CallerCall,
  type Consumer,
  type Contract,
  callerCalls,
  type Finding,
  GUIDE,
  type Interfaces,
  type Requirement,
  type RequirementOf,
} from '../bin/check-contract.mts';
import { linkedDeps } from './pin.mts';

/** The directory the contract's flows row wants a Maestro flow in. */
export const flowsDirectory = (contract: Contract): string =>
  (
    contract.requirements.find(
      (req) => req.kind === 'dir-nonempty' && req.profile === 'e2e',
    ) as RequirementOf<'dir-nonempty'>
  ).target;

/**
 * A repository setting a called workflow depends on and cannot make itself,
 * by the workflows that need it, with the consumer guide section that says why.
 */
export const SETTINGS = [
  {
    workflows: ['publish-badges.yml', 'pr-closed.yml'],
    text: 'exempt the gh-pages branch from any ruleset that requires a pull request, so GITHUB_TOKEN can push the badges',
    guide: 'publish-badgesyml',
  },
  {
    workflows: ['publish-badges.yml', 'build-web.yml'],
    text: 'keep Settings > Pages > Source on "GitHub Actions": a branch source would publish the badges as the site',
    guide: 'publish-badgesyml',
  },
  {
    workflows: ['check-code-scanning.yml'],
    text: 'leave code scanning out of the required checks; on a private repository it needs GitHub Advanced Security',
    guide: 'check-code-scanningyml',
  },
];

/**
 * The release callers the guide shows and sync-tooling does not create, each
 * with the files it needs beside it; the Fastfile and Gemfile come from the
 * contract's own rows.
 */
export const RELEASE_FILES = [
  { path: '.github/workflows/cd-release.yml', guide: 'pr-releaseyml' },
  { path: 'release-please-config.json', guide: 'pr-releaseyml' },
  { path: '.release-please-manifest.json', guide: 'pr-releaseyml' },
  { path: '.github/workflows/cd-internal.yml', guide: 'publish-internalyml' },
  { path: '.github/workflows/cd-beta.yml', guide: 'publish-betayml' },
  { path: '.github/workflows/cd-production.yml', guide: 'publish-productionyml' },
  { path: '.github/workflows/cd-store-listing.yml', guide: 'publish-store-listingyml' },
];

/** What the callers pass or read: repository variables or secrets. */
type Kind = 'vars' | 'secrets';

const link = (anchor: string) => `${GUIDE}#${anchor}`;

/** Each entry of a map of name to the files naming it, in name order, as `show` words it. */
const byName = <Files,>(map: Map<string, Files>, show: (name: string, files: Files) => string): string[] =>
  [...map].toSorted(([a], [b]) => a.localeCompare(b)).map(([name, files]) => show(name, files));

/** Each `<kind>.NAME` a caller's text reads, in name order. */
const reads = (text: string, kind: Kind) =>
  [
    ...new Set(
      [...text.matchAll(new RegExp(`\\b${kind}\\.([A-Za-z_][A-Za-z0-9_]*)`, 'g'))].map(([, name]) => name as string),
    ),
  ]
    .filter((name) => name !== 'GITHUB_TOKEN')
    .toSorted();

/**
 * Whether a caller cannot pass while `<kind>.NAME` is unset, by interfaces.json:
 * one of its calls hands it, with no `||` fallback, to an input or a secret the
 * called workflow marks required.
 */
function requiredBy(calls: CallerCall[], interfaces: Interfaces, kind: Kind, name: string) {
  const pattern = new RegExp(`\\b${kind}\\.${name}\\b`);
  return calls.some((call) => {
    const face = interfaces.workflows[call.workflow];
    if (!face || call.unreadable) return false;
    if (kind === 'secrets') return call.secrets?.has(name) === true && face.secrets[name]?.required === true;
    return [...call.with].some(
      ([input, value]) =>
        face.inputs[input]?.required === true && pattern.test(String(value)) && !String(value).includes('||'),
    );
  });
}

// A sort key, not a comparator that tests each side: engines differ in which side they pass first.
const rank = (file: Caller) => `${file.name === 'ci.yml' ? 0 : 1}${file.name}`;

/**
 * The repository variables and secrets each caller reads, one per line under
 * a heading per file, ci.yml first, each marked required or optional for that
 * caller to pass; null when no caller reads any.
 */
function perCaller(callers: Caller[], interfaces: Interfaces): string | null {
  const files = [...callers].toSorted((a, b) => rank(a).localeCompare(rank(b)));
  const blocks: string[] = [];
  for (const { name, text } of files) {
    const calls = callerCalls([{ name, text }]);
    const lines = (['vars', 'secrets'] as const).flatMap((kind) =>
      reads(text, kind).map(
        (read) =>
          `       ${kind === 'vars' ? 'variable' : 'secret'} ${read}: ${requiredBy(calls, interfaces, kind, read) ? 'required' : 'optional'}`,
      ),
    );
    if (lines.length === 0) continue;
    const noSecret = reads(text, 'secrets').length === 0 ? ' (no secret)' : '';
    blocks.push(`     ${name}${noSecret}`, ...lines);
  }
  if (blocks.length === 0) return null;
  return [
    'the repository variables and secrets each caller reads (Settings > Secrets and variables > Actions); a required one fails its caller while unset, an optional one turns a feature off or keeps its default:',
    ...blocks,
  ].join('\n');
}

/** The optional secrets the called workflows declare and their call does not pass, by name, with the workflows. */
function unpassedSecrets(callers: Caller[], interfaces: Interfaces): Map<string, Set<string>> {
  const found = new Map<string, Set<string>>();
  for (const call of callerCalls(callers)) {
    const face = interfaces.workflows[call.workflow];
    if (!face || call.unreadable || call.secrets === null) continue;
    for (const [name, secret] of Object.entries(face.secrets)) {
      if (secret.required || call.secrets.has(name)) continue;
      if (!found.has(name)) found.set(name, new Set());
      (found.get(name) as Set<string>).add(call.workflow);
    }
  }
  return found;
}

/** The release files the app does not have, the contract's release rows first. */
function missingReleaseFiles(consumer: Consumer, contract: Contract): { path: string; guide: string }[] {
  const rows = contract.requirements
    .filter(
      (req): req is RequirementOf<'file'> =>
        req.kind === 'file' && (req.profile === 'release' || req.toggle === 'check.yml:release'),
    )
    .map((req) => ({
      path: (req.target[0] as string).replace(/^fastlane\//, `${consumer.fastlaneDirectory}/`),
      guide: req.guide,
    }));
  return [...rows, ...RELEASE_FILES].filter((file) => !consumer.io.exists(path.join(consumer.root, file.path)));
}

/**
 * The steps left to a human, in the order to take them, as lines: `mise
 * install` when this run wrote .mise.toml, the repository variables and
 * secrets the callers read or could be passed, each repository setting a
 * called workflow depends on, a Maestro flow while the flows directory is
 * empty, the release files the app lacks, then doctor and check-contract to
 * confirm. `results` is check-contract's verdict on the app as the run left it.
 */
export function nextSteps({
  consumer,
  results,
  contract,
  interfaces,
  wroteMise,
}: {
  consumer: Consumer;
  results: readonly Finding<Requirement>[];
  contract: Contract;
  interfaces: Interfaces;
  wroteMise: boolean;
}): string[] {
  const steps: string[] = [];
  for (const dep of linkedDeps(consumer.pkg)) {
    steps.push(
      `${dep.name} is linked to ${dep.spec.slice('link:'.length)}, for trying it before a release: before this is merged, run sync-tooling without --from, which replaces the link with a pin to a shared-workflows commit (doctor and check-contract fail on the link)`,
    );
  }
  if (wroteMise) steps.push('mise install: the tools .mise.toml now pins, which the git hooks run');
  const variables = perCaller(consumer.callers, interfaces);
  if (variables !== null) steps.push(variables);
  const optional = unpassedSecrets(consumer.callers, interfaces);
  if (optional.size > 0) {
    steps.push(
      [
        `optional secrets the called workflows take and the callers do not pass, each described in its workflow's section of ${GUIDE}:`,
        ...byName(optional, (name, files) => `     ${name} (${[...files].join(', ')})`),
      ].join('\n'),
    );
  }
  for (const setting of SETTINGS.filter((each) => each.workflows.some((workflow) => consumer.uses.has(workflow)))) {
    steps.push(`GitHub setting: ${setting.text} (${link(setting.guide)})`);
  }
  const flows = flowsDirectory(contract);
  const emptyFlows = results.filter(({ req, level }) => req.kind === 'dir-nonempty' && level === 'fail');
  for (const { req } of emptyFlows) steps.push(`${req.target}/ is empty: ${req.fix} (${link(req.guide)})`);
  if (
    !contract.profiles.e2e.workflows.some((workflow) => consumer.uses.has(workflow)) &&
    !consumer.io.isNonEmptyDir(path.join(consumer.root, flows))
  ) {
    steps.push(
      `E2E is off: no caller runs it while ${flows}/ holds no Maestro flow. Write a flow there (react-native-mobile-template's ${flows}/ shows how), then add the e2e job of the guide's ci.yml (${link('consumer-ciyml')})`,
    );
  }
  const release = missingReleaseFiles(consumer, contract);
  if (release.length > 0) {
    steps.push(
      `to release, the files sync-tooling does not create, as the consumer guide shows them: ${byName(
        Map.groupBy(release, (file) => file.guide),
        (anchor, files) => `${files.map((file) => file.path).join(', ')} (${link(anchor)})`,
      ).join(', ')}; then the store-release plugin (${link('the-store-release-plugin')})`,
    );
  }
  steps.push('confirm: pnpm exec doctor, then pnpm exec check-contract; both pass before the first push');
  return steps;
}
