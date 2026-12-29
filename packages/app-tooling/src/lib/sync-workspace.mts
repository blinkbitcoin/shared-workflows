// The build scripts an app's pnpm-workspace.yaml must allow. pnpm 11 and later
// refuse an install (ERR_PNPM_IGNORED_BUILDS) while a dependency has a build
// script nobody decided on, and pnpm 12 reads that decision from the
// allowBuilds map alone: an onlyBuiltDependencies list no longer counts. The
// shared dev dependencies bring two such scripts (lefthook's, which installs
// the git hooks, and @parcel/watcher's, jest's file watcher), listed with their
// reasons in sync/dev-dependencies/package.json (appTooling.allowBuilds).
// sync-tooling adds the entries the app lacks and never removes or changes one
// of its own, a `false` included.

/** The file pnpm reads its settings from. */
export const WORKSPACE = 'pnpm-workspace.yaml';

const key = (name: string) => (/^[A-Za-z0-9][\w.-]*$/.test(name) ? name : `'${name}'`);
/** What to write to pnpm-workspace.yaml, as workspaceWithBuilds gives it. */
export interface WorkspaceBuilds {
  text: string | null;
  added: string[];
  manual: string | null;
}

const NONE: WorkspaceBuilds = { text: null, added: [], manual: null };

/**
 * pnpm-workspace.yaml (`text`, null when there is none) with an allowBuilds
 * entry for each of `names` it lacks, as `{ text, added, manual }`: `text` is
 * null when nothing is to change, `added` the names written, and `manual` a
 * line for a human when allowBuilds is written in a form this does not extend
 * (an inline mapping).
 */
export function workspaceWithBuilds(text: string | null, names: string[]): WorkspaceBuilds {
  const lines = text === null || text.trim() === '' ? [] : text.replace(/\n+$/, '').split('\n');
  const start = lines.findIndex((line) => /^allowBuilds\s*:/.test(line));
  if (start === -1) {
    if (names.length === 0) return NONE;
    return {
      text: `${[...lines, 'allowBuilds:', ...names.map((name) => `  ${key(name)}: true`)].join('\n')}\n`,
      added: names,
      manual: null,
    };
  }
  const header = lines[start] as string;
  if (header.replace(/\s#.*$/, '').trim() !== 'allowBuilds:') {
    const missing = names.filter((name) => !header.includes(name));
    if (missing.length === 0) return NONE;
    return {
      ...NONE,
      manual: `${WORKSPACE} writes allowBuilds inline: add ${missing.map((name) => `${key(name)}: true`).join(', ')} to it by hand, or pnpm refuses the install`,
    };
  }
  const have = new Set<string>();
  let last = start;
  let indent = '  ';
  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i] as string;
    if (!(/^\s/.test(line) || line.trim() === '' || line.startsWith('#'))) break;
    const entry = /^(\s+)(['"]?)([^'":#\s]+)\2\s*:/.exec(line);
    if (!entry) continue;
    indent = entry[1] as string;
    have.add(entry[3] as string);
    last = i;
  }
  const missing = names.filter((name) => !have.has(name));
  if (missing.length === 0) return NONE;
  lines.splice(last + 1, 0, ...missing.map((name) => `${indent}${key(name)}: true`));
  return { text: `${lines.join('\n')}\n`, added: missing, manual: null };
}
