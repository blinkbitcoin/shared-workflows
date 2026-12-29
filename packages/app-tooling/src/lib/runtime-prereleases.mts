// The prereleases an app ships, and the dependencyAge exceptions that allow
// them: one rule for check-dependency-age (weekly, with the registry) and the
// contract's runtime-prereleases row (every pull request, offline), so the two
// cannot disagree.
//
// A runtime dependency (`dependencies`, `optionalDependencies`) ships in the
// app. Its spec names a prerelease when its version does, exact
// (`2.0.0-beta.3`) or as a range (`^2.0.0-beta5`, `~3.0.0-rc.1`): a range
// whose bound is a prerelease is how a beta most often gets in, and the
// lockfile then holds one. An `npm:` alias is read as the version it names. A
// spec from anywhere but the registry (`workspace:`, `github:`, a URL, a path)
// names no registry version, so none of them counts.

/** The runtime fields of a package.json: what ships in the app. */
export const RUNTIME_FIELDS = ['dependencies', 'optionalDependencies'] as const;

export type RuntimeField = (typeof RUNTIME_FIELDS)[number];

/** The runtime tables of a package.json. */
export type RuntimeManifest = Partial<Record<RuntimeField, Record<string, unknown>>>;

/** As much of a dependencyAge exception as allowing a prerelease reads. */
export interface PrereleaseRule {
  name: string;
  version?: string;
  until?: string;
}

/** The prerelease a spec names. */
export interface Prerelease {
  version: string;
  range: string;
}

/** A runtime dependency on a prerelease, and the rule that names it. */
export interface RuntimePrerelease<Rule extends PrereleaseRule = PrereleaseRule> extends Prerelease {
  field: RuntimeField;
  name: string;
  spec: string;
  rule: Rule | undefined;
  allowed: boolean;
}

// A prerelease counts where a range can resolve to it, and an upper bound is
// no exception: semver lets `<X.Y.Z-pre` and `<=X.Y.Z-pre` take X.Y.Z's own
// prereleases below the bound (`>=1.2.0 <2.0.0-rc.1` resolves to
// `2.0.0-beta.1`). Only `<X.Y.Z-0` takes none, since no prerelease sorts below
// `-0`: it is how a range keeps 2.0.0's prereleases out (`>=1.2.0 <2.0.0-0`),
// so that one bound, its operator captured by the first group, is skipped.
const PRERELEASE = /(?:^|[\s^~>=|]|(<=?)\s*)v?(\d+\.\d+\.\d+-[0-9A-Za-z.-]+)/g;

/** Whether a match is a `<X.Y.Z-0` bound, which admits no prerelease. */
const excludesPrereleases = ([, operator, version]: RegExpMatchArray) =>
  operator === '<' && /^\d+\.\d+\.\d+-0$/.test(version as string);

/**
 * The prerelease a spec names, `{ version, range }` (the prerelease version,
 * and the spec without its alias), or null when it names none.
 */
export function prereleaseIn(spec: string): Prerelease | null {
  const alias = /^npm:(?:@[^/@]+\/)?[^@]+@(.+)$/.exec(spec);
  const range = (alias ? (alias[1] as string) : spec).trim();
  if (range.includes(':') || range.includes('/')) return null;
  const match = [...range.matchAll(PRERELEASE)].find((found) => !excludesPrereleases(found));
  return match ? { version: match[2] as string, range } : null;
}

/** Whether `name` matches a rule's name, `*` standing for any run of characters. */
export function nameMatches(pattern: string, name: string): boolean {
  const escaped = pattern.split('*').map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'));
  return new RegExp(`^${escaped.join('.*')}$`).test(name);
}

/** Whether a rule's `until` day is over at `now` (the day itself still holds). */
export const lapsed = (rule: Partial<PrereleaseRule>, now: number): boolean =>
  rule.until !== undefined && now > Date.parse(`${rule.until}T23:59:59.999Z`);

/** The package an `npm:` alias names, or the dependency's own name. */
const registryName = (name: string, spec: string) => /^npm:((?:@[^/@]+\/)?[^@]+)@/.exec(spec)?.[1] ?? name;

/**
 * The first rule that names this prerelease: by the dependency's name or the
 * package its alias names, and, when the rule has a `version`, by the
 * prerelease version or the whole range. A lapsed rule is still returned, so a
 * caller can say it lapsed; `allows` says whether it holds at `now`.
 */
export function prereleaseRule<Rule extends PrereleaseRule>(
  name: string,
  spec: string,
  prerelease: Prerelease,
  rules: Rule[],
): Rule | undefined {
  const target = registryName(name, spec);
  return rules.find(
    (rule) =>
      (nameMatches(rule.name, name) || nameMatches(rule.name, target)) &&
      (rule.version === undefined || rule.version === prerelease.version || rule.version === prerelease.range),
  );
}

/** Whether a rule allows a prerelease at `now`: there is one and it has not lapsed. */
export const allows = (rule: Partial<PrereleaseRule> | undefined, now: number): boolean =>
  rule !== undefined && !lapsed(rule, now);

/**
 * Every prerelease among a package.json's runtime dependencies, in field
 * order: `{ field, name, spec, version, range, rule, allowed }`.
 */
export function runtimePrereleases<Rule extends PrereleaseRule>(
  manifest: RuntimeManifest | null | undefined,
  rules: Rule[],
  now: number,
): RuntimePrerelease<Rule>[] {
  const found: RuntimePrerelease<Rule>[] = [];
  for (const field of RUNTIME_FIELDS) {
    for (const [name, spec] of Object.entries(manifest?.[field] ?? {})) {
      if (typeof spec !== 'string') continue;
      const prerelease = prereleaseIn(spec);
      if (prerelease === null) continue;
      const rule = prereleaseRule(name, spec, prerelease, rules);
      found.push({ field, name, spec, ...prerelease, rule, allowed: allows(rule, now) });
    }
  }
  return found;
}
