// The inputs of a Nix flake.lock and how far each lags, for check-dependency-age.
//
// Each input the flake names itself (the root node's inputs) is a development
// dependency; an input of an input moves with it, and one that `follows`
// another is that other one. Only a `github` input has dates to read; any
// other type is skipped with a note.
//
// An input is one of two kinds:
//
// - A release branch, a ref holding a version (`nixos-25.05`,
//   `nixpkgs-25.05-darwin`): a line, as Ruby's `3.3` is. It is as old as the
//   point it branched from the repository's default branch, and a higher
//   branch of the same name (`nixos-25.11`) is newer once its own branch point
//   is out of the cooldown. While it is the newest line, it is also held to
//   the next rule, so its lock cannot sit still either.
// - Any other branch (`nixos-unstable`, or no ref: the default branch): as old
//   as its lock, the commit `nix flake update` last took, and newer once the
//   branch has a commit after it that is out of the cooldown.
//
// Fetching goes through `get(url, what)`, so the program owns the network, its
// headers and its errors, and the tests answer from a table.
const DAY = 86_400_000;
const GITHUB_API = 'https://api.github.com';
/** A ref that names a release line, as `{ prefix, major, minor, suffix }`, or null. */
export function releaseLine(ref) {
    const match = /^(.*?\D)?(\d+)\.(\d+)(\D.*)?$/.exec(ref ?? '');
    if (!match)
        return null;
    return { prefix: match[1] ?? '', major: Number(match[2]), minor: Number(match[3]), suffix: match[4] ?? '' };
}
/** Whether line `a` is higher than line `b`. */
const higher = (a, b) => a.major > b.major || (a.major === b.major && a.minor > b.minor);
/**
 * The root inputs of a flake.lock as pins: name, repository, ref, the locked
 * commit and its date. `version.text` is the ref, or the short commit for an
 * input without one, which is what a dependencyAge exception's `version` names.
 */
export function flakePins(lock, file) {
    const nodes = lock.nodes ?? {};
    const pins = [];
    for (const [name, target] of Object.entries(nodes[lock.root ?? 'root']?.inputs ?? {})) {
        if (Array.isArray(target))
            continue;
        const pin = { source: 'flake', file, kind: 'dev', name };
        const node = nodes[target];
        const type = node?.locked?.type ?? 'unlocked';
        if (type !== 'github') {
            pins.push({ ...pin, skip: `a ${type} input has no release dates to read; only github inputs are checked` });
            continue;
        }
        const { locked, original } = node;
        const { owner, repo, rev, lastModified } = locked;
        const ref = original?.ref;
        pins.push({
            ...pin,
            repository: `${owner}/${repo}`,
            ref,
            rev,
            lockedDate: new Date(lastModified * 1000),
            version: { text: ref ?? rev.slice(0, 7) },
        });
    }
    return pins;
}
/** The date a GitHub API object nests under `keys`, or an error naming `what`. */
function dateAt(object, keys, what) {
    const text = keys.reduce((node, key) => node?.[key], object);
    if (typeof text !== 'string')
        throw new Error(`registry error: ${what} has no date`);
    return new Date(text);
}
/**
 * The verdict on one flake input: `{ pinnedDate, pinnedText, age, newest, stale }`,
 * `newest` being `{ version: { text }, date }` or null, as the program prints them.
 */
export async function flakeVerdict(pin, { get, now, limitDays, cooldownDays }) {
    const api = `${GITHUB_API}/repos/${pin.repository}`;
    let defaultBranch;
    const branchOf = async () => {
        defaultBranch ??= (await get(api, `the repository ${pin.repository}`))
            .default_branch;
        return defaultBranch;
    };
    const outOfCooldown = (date) => (now - date.getTime()) / DAY >= cooldownDays;
    const line = releaseLine(pin.ref);
    if (line) {
        const branchPoint = async (branch) => {
            const what = `where ${branch} branched in ${pin.repository}`;
            const comparison = await get(`${api}/compare/${await branchOf()}...${branch}?per_page=1`, what);
            return dateAt(comparison, ['merge_base_commit', 'commit', 'committer', 'date'], what);
        };
        const refs = (await get(`${api}/git/matching-refs/heads/${line.prefix}`, `the ${line.prefix}* branches of ${pin.repository}`));
        const newer = refs
            .map((entry) => entry.ref.replace(/^refs\/heads\//, ''))
            .map((branch) => ({ branch, line: releaseLine(branch) }))
            .filter((candidate) => candidate.line?.prefix === line.prefix &&
            candidate.line.suffix === line.suffix &&
            higher(candidate.line, line))
            .toSorted((a, b) => b.line.major - a.line.major || b.line.minor - a.line.minor);
        for (const candidate of newer) {
            const date = await branchPoint(candidate.branch);
            if (!outOfCooldown(date))
                continue;
            // releaseLine matched it, so there is a ref.
            const pinnedRef = pin.ref;
            const pinnedDate = await branchPoint(pinnedRef);
            const age = Math.floor((now - pinnedDate.getTime()) / DAY);
            if (age > limitDays)
                return {
                    pinnedDate,
                    pinnedText: pinnedRef,
                    age,
                    newest: { version: { text: candidate.branch }, date },
                    stale: true,
                };
            break;
        }
    }
    const ref = pin.ref ?? (await branchOf());
    const until = new Date(now - cooldownDays * DAY).toISOString();
    const what = `the commits of ${ref} in ${pin.repository}`;
    const [commit] = (await get(`${api}/commits?sha=${encodeURIComponent(ref)}&until=${until}&per_page=1`, what));
    const age = Math.floor((now - pin.lockedDate.getTime()) / DAY);
    const date = commit === undefined ? null : dateAt(commit, ['commit', 'committer', 'date'], what);
    const moved = commit !== undefined && commit.sha !== pin.rev && date > pin.lockedDate;
    return {
        pinnedDate: pin.lockedDate,
        pinnedText: `${ref}@${pin.rev.slice(0, 7)}`,
        age,
        newest: moved ? { version: { text: `${ref}@${commit.sha.slice(0, 7)}` }, date: date } : null,
        stale: moved && age > limitDays,
    };
}
