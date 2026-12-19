#!/usr/bin/env node
// Render packages/app-tooling/contract.json as the requirement table in
// docs/adopting-an-existing-repo.md.
//
// Generated rather than written, because this is the third place the same facts
// would otherwise live - the checker reads contract.json, the consumer guide
// describes the same requirements in prose, and an adoption checklist is
// exactly the kind of list that is right on the day it is written and wrong six
// months later. The prose around the table is written by hand; only the table
// between the markers comes from here, and test/contract-program.bats fails when
// the committed file and this output disagree.
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..', '..');

export const START = '<!-- contract-table:start -->';
export const END = '<!-- contract-table:end -->';

/**
 * How a section names its profile, from the contract's own profile entry: its
 * title, else its one workflow in backticks, else the profile's name.
 */
export function profileTitle(name, profile) {
  if (profile.title) return profile.title;
  return profile.workflows.length === 1 ? `\`${profile.workflows[0]}\`` : name;
}

export const STACK_TITLE = { expo: 'Expo apps only', bare: 'bare React Native apps only' };

/**
 * What a reader has to do about one requirement, in a sentence, and for which
 * native stack when it applies to one only.
 */
export function need(req) {
  const base = needOnEitherStack(req);
  const only = [req.stack && STACK_TITLE[req.stack], req.workflow && `when you call ${[req.workflow].flat().map((name) => `\`${name}\``).join(' or ')}`].filter(Boolean);
  return only.length > 0 ? `${base} (${only.join(', ')})` : base;
}

function needOnEitherStack(req) {
  if (req.severity === 'degrades') return 'optional — a fallback runs';
  if (req.toggleValue === 'script-name') return `required, or pass \`${req.toggle.split(':')[1]}: ''\``;
  if (req.toggle && req.defaultOn) return `required, or pass \`${req.toggle.split(':')[1]}: false\``;
  if (req.toggle) return `only if you set \`${req.toggle.split(':')[1]}: true\``;
  return 'required';
}

/**
 * How a requirement's target reads in the table.
 *
 * The join is not cosmetic: a list of alternatives and a list of things all of
 * which are needed look identical as data. An Expo config is satisfied by any
 * one of app.config.ts / app.json; a mise config has to pin node AND pnpm, and
 * "node or pnpm" would read as a choice the reader does not have.
 */
export function targetOf(req) {
  if (req.kind === 'one-pin') return 'one shared-workflows commit for every call, package and lockfile entry';
  if (req.kind === 'runtime-prereleases') return 'a reason in `app-tooling.json` for each prerelease in `dependencies` or `optionalDependencies`';
  if (req.kind === 'caller-permissions') return 'a `permissions:` on every job that calls a shared workflow, granting what that workflow needs';
  const all = Array.isArray(req.target) ? req.target : [req.target];
  const quoted = all.map((t) => `\`${t}\``);
  const conjunction = ['file', 'no-copy'].includes(req.kind) ? 'or' : 'and';
  const joined =
    quoted.length <= 2
      ? quoted.join(` ${conjunction} `)
      : `${quoted.slice(0, -1).join(', ')} ${conjunction} ${quoted.at(-1)}`;
  if (req.kind === 'pinned-tool') return `${joined} in your mise config`;
  if (req.kind === 'lane') return `the ${joined} lanes`;
  if (req.kind === 'make-ci-reaches-ci') return 'every gate CI runs, reachable from `make ci`';
  if (req.kind === 'ci-runs-make-ci') return 'every gate `make ci` runs, run by CI';
  if (req.kind === 'lane-environment') return `lanes that read only these \`${req.prefix}*\` names: ${joined}`;
  if (req.kind === 'no-copy') return `no ${joined}`;
  if (req.kind === 'tracked-dir') return `${joined}, committed to git`;
  if (req.kind === 'file-mentions') return `${req.files.map((file) => `\`${file}\``).join(' or ')} mentioning ${joined}`;
  if (req.kind === 'hosted-runner') return `${joined} left out, or set to the pinned Xcode's hosted image or a self-hosted label`;
  return joined;
}

export function renderTable(contract) {
  const lines = [];
  for (const [name, profile] of Object.entries(contract.profiles)) {
    const rows = contract.requirements.filter((r) => r.profile === name);
    if (rows.length === 0) continue;
    lines.push('', `### If you call ${profileTitle(name, profile)}`, '');
    lines.push('| What | You need | Why |', '| --- | --- | --- |');
    for (const req of rows) {
      lines.push(`| ${targetOf(req)} | ${need(req)} | ${req.neededBy} |`);
    }
  }
  return lines.join('\n');
}

/** The file's text with the generated block replaced. */
export function splice(text, table) {
  const start = text.indexOf(START);
  const end = text.indexOf(END);
  if (start === -1 || end === -1) {
    throw new Error(`::error::the adoption doc has lost its ${START} / ${END} markers`);
  }
  return `${text.slice(0, start + START.length)}\n${table}\n\n${text.slice(end)}`;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const contract = JSON.parse(readFileSync(path.join(ROOT, 'packages/app-tooling/contract.json'), 'utf8'));
  const doc = path.join(ROOT, 'docs/adopting-an-existing-repo.md');
  const text = readFileSync(doc, 'utf8');
  const next = splice(text, renderTable(contract));
  if (process.argv.includes('--write')) {
    writeFileSync(doc, next);
    console.log(next === text ? 'adoption doc already up to date' : 'adoption doc rewritten');
  } else {
    process.stdout.write(next);
  }
}
