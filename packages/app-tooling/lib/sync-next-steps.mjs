// What is left for a human once sync-tooling has run, read off the app as the
// run left it: the callers it now has, the contract's rows and the reusable
// workflows' interfaces (interfaces.json). Nothing here is a list of what an
// app usually needs; each step is there because something in the app asks
// for it, and goes once that thing is done.
import path from 'node:path';
import { callerCalls, GUIDE } from '../bin/check-contract.mjs';

/** The directory the contract's flows row wants a Maestro flow in. */
export const flowsDirectory = (contract) => contract.requirements.find((req) => req.kind === 'dir-nonempty' && req.profile === 'e2e').target;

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

const link = (anchor) => `${GUIDE}#${anchor}`;

/** `name (a.yml, b.yml)` for each entry of a map of name to the files naming it, in name order; `show` words an entry otherwise. */
const byName = (map, show = (name, files) => `${name} (${[...files].join(', ')})`) =>
  [...map]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, files]) => show(name, files))
    .join(', ');

/** Each `<kind>.NAME` the callers' text reads, as a map of name to the files reading it. */
function reads(callers, kind) {
  const found = new Map();
  for (const { name, text } of callers) {
    for (const [, read] of text.matchAll(new RegExp(`\\b${kind}\\.([A-Za-z_][A-Za-z0-9_]*)`, 'g'))) {
      if (read === 'GITHUB_TOKEN') continue;
      if (!found.has(read)) found.set(read, new Set());
      found.get(read).add(name);
    }
  }
  return found;
}

/** The optional secrets the called workflows declare and their call does not pass, by name, with the workflows. */
function unpassedSecrets(callers, interfaces) {
  const found = new Map();
  for (const call of callerCalls(callers)) {
    const face = interfaces.workflows[call.workflow];
    if (!face || call.unreadable || call.secrets === null) continue;
    for (const [name, secret] of Object.entries(face.secrets)) {
      if (secret.required || call.secrets.has(name)) continue;
      if (!found.has(name)) found.set(name, new Set());
      found.get(name).add(call.workflow);
    }
  }
  return found;
}

/** The release files the app does not have, the contract's release rows first. */
function missingReleaseFiles(consumer, contract) {
  const rows = contract.requirements
    .filter((req) => req.kind === 'file' && (req.profile === 'release' || req.toggle === 'check.yml:release'))
    .map((req) => ({ path: req.target[0].replace(/^fastlane\//, `${consumer.fastlaneDirectory}/`), guide: req.guide }));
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
export function nextSteps({ consumer, results, contract, interfaces, wroteMise }) {
  const steps = [];
  if (wroteMise) steps.push('mise install: the tools .mise.toml now pins, which the git hooks run');
  const variables = reads(consumer.callers, 'vars');
  if (variables.size > 0) {
    steps.push(`the repository variables the callers read, empty until set (Settings > Secrets and variables > Actions > Variables): ${byName(variables)}`);
  }
  const secrets = reads(consumer.callers, 'secrets');
  if (secrets.size > 0) steps.push(`the repository secrets the callers pass (Settings > Secrets and variables > Actions > Secrets): ${byName(secrets)}`);
  const optional = unpassedSecrets(consumer.callers, interfaces);
  if (optional.size > 0) {
    steps.push(`optional secrets the called workflows take and the callers do not pass, each described in its workflow's section of ${GUIDE}: ${byName(optional)}`);
  }
  for (const setting of SETTINGS.filter((each) => each.workflows.some((workflow) => consumer.uses.has(workflow)))) {
    steps.push(`GitHub setting: ${setting.text} (${link(setting.guide)})`);
  }
  const flows = flowsDirectory(contract);
  const emptyFlows = results.filter(({ req, level }) => req.kind === 'dir-nonempty' && level === 'fail');
  for (const { req } of emptyFlows) steps.push(`${req.target}/ is empty: ${req.fix} (${link(req.guide)})`);
  if (!contract.profiles.e2e.workflows.some((workflow) => consumer.uses.has(workflow)) && !consumer.io.isNonEmptyDir(path.join(consumer.root, flows))) {
    steps.push(
      `E2E is off: no caller runs it while ${flows}/ holds no Maestro flow. Write a flow there (react-native-mobile-template's ${flows}/ shows how), then add the e2e job of the guide's ci.yml (${link('consumer-ciyml')})`,
    );
  }
  const release = missingReleaseFiles(consumer, contract);
  if (release.length > 0) {
    steps.push(
      `to release, the files sync-tooling does not create, as the consumer guide shows them: ${byName(Map.groupBy(release, (file) => file.guide), (anchor, files) => `${files.map((file) => file.path).join(', ')} (${link(anchor)})`)}; then the store-release plugin (${link('the-store-release-plugin')})`,
    );
  }
  steps.push('confirm: pnpm exec doctor, then pnpm exec check-contract; both pass before the first push');
  return steps;
}
