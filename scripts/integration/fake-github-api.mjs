// The REST and GraphQL API of the fake GitHub (fake-github.mjs mounts it for
// api.github.com and uploads.github.com): the calls the workflows and the
// scripts they run make, answered from in-memory state, and nothing else.
//
// The state, seeded per scenario (fake-github.mjs --seed FILE) and answered at
// GET /__state:
//
//   { releases: [{ id, repository, tag_name, name, body, draft, prerelease,
//                  make_latest, assets: [{ id, name, content_type, size,
//                                          data (base64) }] }],
//     runs: [{ id, repository, workflow (file name), head_sha, head_branch,
//              status, conclusion, reruns }],
//     dispatches: [{ repository, workflow, ref, inputs }],
//     pulls: [{ repository, number, title, body, state, labels: [names],
//               headRefName, baseRefName }],
//     pushes: [...] (fake-github.mjs records them), sarifs: [{ repository,
//              id, commit_sha, ref, tool_names }],
//     databases: [{ repository, id, language, name, commit_oid, size }] }
//
// Refs are not state: they live in the bare repositories, as on GitHub, where
// the refs API, a push and a release's tag share one namespace. So a tag that
// was pushed cannot be reserved again, a ref the API makes can be cloned, and
// publishing a release makes its tag when the repository lacks it: a create
// that is not a draft, or an edit that publishes a draft or moves a published
// release to another tag. A draft has no tag on GitHub until it is published:
// its URLs name an untagged form (untaggedName), and two drafts may name one
// tag, of which only the first published gets it.
// An owner and a repository name are taken in any case, as on GitHub
// (repositoryDirectory): state is keyed by the canonical name, as on disk.
// Release and asset ids are never given twice, not even after a delete.
// repositoryView gives one repository's flat view, which fake-github.mjs
// serves at GET /__state?repository=<owner>/<repository>.
//
// Writes need credentials, as on GitHub: a POST, PATCH, PUT or DELETE that
// a route declares, GraphQL included (GitHub answers no GraphQL request
// without them), carrying no Authorization header with a token in it
// (hasCredentials) is GitHub's 401 `Requires authentication`, logged as
// `denied`, before the route reads or changes anything. A read (GET, HEAD)
// needs none: every repository here is public, as the repository route says.
//
// A write is also judged by what its token may do (createAuthority), as
// GitHub does. Each write route names the GITHUB_TOKEN permission it needs
// (the SCOPE of its `on(METHOD, PATTERN, SCOPE)`), from GitHub's
// "Permissions required for GitHub Apps"
// (https://docs.github.com/rest/authentication/permissions-required-for-github-apps)
// and each endpoint's own page: releases, their assets, git refs, trees,
// commits and a push `contents`; pull requests `pull-requests`; a label on a
// pull request `issues` or `pull-requests` (either, as "Add labels to an
// issue" lists); dispatches, cancels and reruns `actions`; SARIF, the
// code-scanning analysis reports and CodeQL databases `security-events`; the
// one GraphQL mutation, PullRequestUpdate, `pull-requests` (graphqlScope);
// the App's access token request none (the App's JWT signs it). The
// GITHUB_TOKEN (act's integration-fake-token) has the permissions of the job
// that sent it (fake-github.mjs's jobOf works out which); the App
// installation token those of the App (the seed's `app.permissions`, every
// one by default) narrowed to the `permissions` its token request asked for.
// A write the token may not make is GitHub's 403 `Resource not accessible by
// integration`, logged as `forbidden` with the job in `job` and `detail`,
// before the route reads or changes anything. Any other token is not judged.
// A judged token without `workflows: write` (a GITHUB_TOKEN never has it) is
// also held to GitHub's workflows rule (workflowChange,
// docs/decisions/app-0017-build-tag-reserved-at-push.md) wherever the API
// makes or moves a ref: POST and PATCH of git/refs, and a release that makes
// its tag. A commit whose workflow files differ from the default branch's tip,
// or a move or a commit no ref holds that removes a workflow file, is the same
// 403, logged `forbidden` with the file in `detail`, and nothing is made; a
// push is held to it in fake-github.mjs.
//
// Each route names the line that calls it. A route nothing here calls is not
// declared: the handler returns false and the caller answers 501.
// release-please-action is cited as RPA:<line>, a line of the dist/index.js of
// googleapis/release-please-action@v5 (45996ed1f6d02564a971a2fa1b5860e934307cf7),
// the version .github/workflows/pr-release.yml:133 runs; its trees, blobs,
// commits and refs are read from and written into the bare repository.

import { createHash } from 'node:crypto';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

/** An owner or repository name: no path separator, and no leading dot or dash. */
const NAME = '[A-Za-z0-9_][A-Za-z0-9_.-]*?';
const REPO = `^/repos/(${NAME})/(${NAME})`;

/** NAME alone: the whole of an owner or repository name, whatever it came from (a path, a GraphQL variable). */
const WHOLE_NAME = new RegExp(`^${NAME}$`);

/** The entries of the directory DIR, none when it cannot be read. */
function entriesOf(dir) {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

/**
 * The directory of the bare repository OWNER/NAME under REPOSDIR,
 * REPOSDIR/<owner>/<name>.git, or null when it is not there. GitHub takes an
 * owner and a repository name in any case (`Blinkbitcoin/React-Native-Mobile-Template`
 * is the lower-case repository), so both are matched regardless of case, and
 * the directory found is spelled as on disk: its canonical name, which
 * repositoryName reads back. OWNER and NAME may come from a GraphQL
 * request's variables, which no route pattern has checked: one that is not a
 * whole name (`..`, a slash, an absolute path) names no repository, so
 * nothing outside REPOSDIR is ever read or written.
 */
export function repositoryDirectory(reposDir, owner, name) {
  if (typeof owner !== 'string' || typeof name !== 'string' || !WHOLE_NAME.test(owner) || !WHOLE_NAME.test(name)) return null;
  const same = (wanted) => (entry) => entry.toLowerCase() === wanted.toLowerCase();
  for (const ownerEntry of entriesOf(reposDir).filter(same(owner))) {
    const found = entriesOf(path.join(reposDir, ownerEntry)).find(same(`${name}.git`));
    if (found) return path.join(reposDir, ownerEntry, found);
  }
  return null;
}

/** The canonical `<owner>/<repository>` of the bare repository in DIR, `<owner>/<repository>.git`, as spelled on disk. */
export function repositoryName(dir) {
  return `${path.basename(path.dirname(dir))}/${path.basename(dir, '.git')}`;
}

/** The run id act gives every run (GITHUB_RUN_ID), and the workflow file the fake names for it: act's caller is not one it can see. */
export const ACT_RUN_ID = 1;
export const ACT_WORKFLOW = 'act.yml';

/**
 * The fastlane the lanes run: the fixture consumer's Gemfile.lock pins
 * `fastlane (2.239.0)` (blinkbitcoin/react-native-mobile-template at
 * test/integration/consumer.json's commit 9e25aef, Gemfile.lock:122). Move it
 * with that pin: a release newer than it prints fastlane's changelog.
 */
export const FASTLANE_VERSION = '2.239.0';

/** The state a run starts from: every collection empty, then SEED's over them. */
export function initialState(seed = {}) {
  return { releases: [], runs: [], dispatches: [], pulls: [], pushes: [], sarifs: [], databases: [], ...seed };
}

/** A stable positive number for a workflow file name: the id the API gives it. */
export function workflowId(file) {
  let hash = 2166136261;
  for (const char of file) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619) >>> 0;
  return hash % 1_000_000_000;
}

/**
 * The ref a refs route names. octokit sends the ref's slashes as %2F
 * (`git/ref/heads%2Frelease-please--branches--main`, RPA:18463, RPA:18636),
 * which GitHub decodes; a segment whose escapes do not decode to UTF-8
 * (`%E0%A4`) is taken as it is, and names no ref, a 404 as on GitHub. A
 * malformed escape never gets here (MALFORMED_ESCAPE).
 */
export function refName(segment) {
  return `refs/${decodedSegment(segment)}`;
}

/**
 * A path SEGMENT with its escapes decoded (a branch name's `%2F` becomes the
 * slash octokit encoded), or as it is when they do not decode to UTF-8.
 */
function decodedSegment(segment) {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/**
 * Whether the Authorization header HEADER carries credentials: a `Bearer` or
 * `token` scheme with a value (gh, octokit, release-please, an App's JWT), or
 * `Basic` whose `user:password` has a password (actions/checkout's
 * `x-access-token:<token>`, which git sends). Any non-empty token passes.
 */
export function hasCredentials(header) {
  const [, scheme, value] = /^(bearer|token|basic)\s+(\S+)\s*$/i.exec(typeof header === 'string' ? header : '') ?? [];
  if (!scheme) return false;
  if (scheme.toLowerCase() !== 'basic') return true;
  const pair = Buffer.from(value, 'base64').toString();
  const colon = pair.indexOf(':');
  return colon >= 0 && colon < pair.length - 1;
}

/** GitHub's answer to a write without credentials (`401`). */
export const REQUIRES_AUTHENTICATION = { message: 'Requires authentication', documentation_url: 'https://docs.github.com/rest', status: '401' };

/** Thrown by a declared route on a write without credentials; the handler answers it 401. */
const UNAUTHENTICATED = Symbol('unauthenticated');

/** act's GITHUB_TOKEN in a run (run.sh's `-s GITHUB_TOKEN=`), judged by its job's permissions. */
export const GITHUB_TOKEN = 'integration-fake-token';

/** The App installation token the first access token request gets; the next ones end in -2, -3. */
export const INSTALLATION_TOKEN = 'ghs_fake-installation-token';

/** GitHub's answer to a write the token's permissions do not allow (`403`). */
export const NOT_ACCESSIBLE = {
  message: 'Resource not accessible by integration',
  documentation_url: 'https://docs.github.com/rest',
  status: '403',
};

/**
 * Thrown by a declared route on a write its token may not make; the handler
 * answers it 403. Its message, the log line's `detail`, is DETAIL when given
 * (a rule other than a missing scope), else the scope WHO lacks.
 */
export class Forbidden extends Error {
  constructor(who, scope, detail) {
    super(detail ?? `${who} has no ${[scope].flat().join(' or ')}: write`);
    this.who = who;
    this.missingScope = detail === undefined;
  }
}

/** The directory of a repository's workflow files, as a pathspec. */
const WORKFLOWS_DIRECTORY = '.github/workflows/';

/** GitHub's words refusing a ref that brings the workflow FILE to a token without `workflows` permission. */
export function workflowRefusal(file) {
  return `refusing to allow a GitHub App to create or update workflow \`${file}\` without \`workflows\` permission`;
}

/**
 * GitHub's workflows rule (docs/decisions/app-0017-build-tag-reserved-at-push.md):
 * a token without `workflows` permission may not create or move a ref (a
 * branch, a tag, the tag a release makes) to a commit whose workflow files
 * differ from the default branch's tip, nor remove one.
 *
 * The first file under .github/workflows/ that the commit TARGET peels to in
 * DIR adds or changes against BASE, the tip's commit (every one it holds when
 * BASE is null: the default branch has no commit yet); then the first it
 * removes against OLD, the ref's commit before the move (none for a new ref);
 * then the first a commit removes that TARGET brings: one no ref holds, the
 * refs MOVED (the push's own, already moved) left out and the commits HELD
 * (their values before it) counted as held. Null when there is none, or when
 * TARGET names no commit.
 *
 * GitHub documents the permission as adding and updating workflow files, and
 * a file as allowed without it when the same path and contents are on another
 * branch; it says nothing of removing one. So removals are refused, the
 * stricter reading, since the fake must not let through what GitHub might
 * refuse. What is known to pass stays passing: an orphan gh-pages branch,
 * which holds no workflow and whose commits remove none, is pushed with
 * GITHUB_TOKEN as any badge publish does, and so is a new ref at a commit the
 * repository already holds. GIT(dir, args) resolves to `{ code, stdout,
 * stderr }`; throws, naming the command, when git fails.
 */
export async function workflowChange(git, dir, target, base, { old = null, moved = [], held = [] } = {}) {
  const peeled = await git(dir, ['rev-parse', '--verify', '--quiet', `${target}^{commit}`]);
  if (peeled.code !== 0) return null;
  const commit = peeled.stdout.toString().trim();
  const listings = [
    base
      ? ['diff', '--name-only', '-z', '--no-renames', '--diff-filter=AMT', base, commit, '--', WORKFLOWS_DIRECTORY]
      : ['ls-tree', '-r', '-z', '--name-only', commit, '--', WORKFLOWS_DIRECTORY],
    ...(old ? [['diff', '--name-only', '-z', '--no-renames', '--diff-filter=D', old, commit, '--', WORKFLOWS_DIRECTORY]] : []),
    ['log', '--format=', '--name-only', '-z', '--no-renames', '--diff-filter=D', commit, '--not', ...held, ...moved.map((ref) => `--exclude=${ref}`), '--all', '--', WORKFLOWS_DIRECTORY],
  ];
  for (const args of listings) {
    const listed = await git(dir, args);
    if (listed.code !== 0) throw new Error(`git ${args[0]} exited ${listed.code}: ${listed.stderr}`);
    // A path under .github/workflows/ starts with no white space; log's blank format lines do.
    const file = listed.stdout.toString().split('\0').map((name) => name.trim()).find(Boolean);
    if (file) return file;
  }
  return null;
}

/** The token an Authorization header HEADER carries: a Bearer or token value, or a Basic password; null for none. */
export function tokenOf(header) {
  const [, scheme, value] = /^(bearer|token|basic)\s+(\S+)\s*$/i.exec(typeof header === 'string' ? header : '') ?? [];
  if (!scheme) return null;
  if (scheme.toLowerCase() !== 'basic') return value;
  const pair = Buffer.from(value, 'base64').toString();
  return pair.includes(':') ? pair.slice(pair.indexOf(':') + 1) : null;
}

/**
 * Whether PERMISSIONS (scope to `read` or `write`; null for every one) allow
 * a write needing SCOPE, a scope or a list of which any one is enough. No
 * scope is a write that needs none.
 */
export function allows(permissions, scope) {
  if (!scope || permissions === null) return true;
  return [scope].flat().some((name) => permissions[name] === 'write');
}

const RANK = { read: 1, write: 2 };

/**
 * Who may write what. `judge(req)` gives `{ who, permissions }` for a request
 * whose token is judged (permissions null: every write), or null for a token
 * that is not; `issue(requested)` an App installation token. JOBOF(req)
 * judges the GITHUB_TOKEN (fake-github.mjs's jobOf, from the request's
 * address); without it the GITHUB_TOKEN is not judged. APP is the seed's
 * `app`: its `permissions`, absent for every one.
 *
 * `movedOn(req, who)` is asked before a write is refused as WHO's: whether the
 * request turns out to be another job's. Docker can lend the address of a job
 * that just ended to the next one before run.sh has recorded it, and that
 * job's first write is then judged as the ended one's. Looked at every POLL ms
 * for SETTLE ms, which a write that is rightly refused waits out.
 */
export function createAuthority({ jobOf, app = {}, settle = 0, poll = 250, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) } = {}) {
  const granted = app.permissions ?? null;
  const installations = new Map();
  return {
    async judge(req) {
      const token = tokenOf(req.headers.authorization);
      if (token === GITHUB_TOKEN) return jobOf ? jobOf(req) : null;
      if (installations.has(token)) return { who: 'the App installation token', permissions: installations.get(token) };
      return null;
    },
    async movedOn(req, who) {
      if (!jobOf || tokenOf(req.headers.authorization) !== GITHUB_TOKEN) return false;
      for (let waited = 0; waited < settle; waited += poll) {
        await sleep(poll);
        if ((await jobOf(req)).who !== who) return true;
      }
      return false;
    },
    /**
     * A token for REQUESTED (an access token request's `permissions`): the
     * App's own when it asks for none, else those it asks for, each within
     * the App's (GitHub's 422 otherwise). `{ token, permissions }`, or
     * `{ refused }` with GitHub's message.
     */
    issue(requested) {
      const asked = requested && typeof requested === 'object' && Object.keys(requested).length > 0 ? requested : null;
      if (asked && granted && Object.entries(asked).some(([scope, level]) => !((RANK[granted[scope]] ?? 0) >= (RANK[level] ?? 3)))) {
        return { refused: 'The permissions requested are not granted to this installation.' };
      }
      const token = installations.size === 0 ? INSTALLATION_TOKEN : `${INSTALLATION_TOKEN}-${installations.size + 1}`;
      const permissions = asked ?? granted;
      installations.set(token, permissions);
      return { token, permissions };
    },
  };
}

/** The permission a GraphQL REQUEST needs: PullRequestUpdate, a mutation, pull-requests; a query none. */
export function graphqlScope(request) {
  return operationName(request) === 'PullRequestUpdate' ? 'pull-requests' : null;
}

/** The highest id in ITEMS plus one, at least 1. */
function nextId(items) {
  return items.reduce((top, item) => Math.max(top, item.id), 0) + 1;
}

/**
 * The name GitHub gives an uploaded asset called NAME: it "renames asset
 * filenames that have special characters, non-alphanumeric characters, and
 * leading or trailing periods" (the REST documentation, "Upload a release
 * asset"). Each run of characters other than letters, digits, `.`, `-`, `_`
 * and `+` becomes one period, runs of periods one period, and the periods at
 * either end go (`My App (1).zip` is `My.App.1.zip`; the exact rule is
 * inferred from GitHub's answers, the documentation gives none). Empty when
 * nothing is left.
 */
export function assetName(name) {
  return name
    .replace(/[^A-Za-z0-9._+-]+/g, '.')
    .replace(/\.{2,}/g, '.')
    .replace(/^\.|\.$/g, '');
}

/**
 * The release of REPOSITORY in RELEASES that GitHub marks latest: the newest
 * published one that is not a pre-release, passing over one an edit told
 * not to be (`make_latest: 'false'`, gh release edit --latest=false).
 */
function latestRelease(releases, repository) {
  return releases.findLast((item) => item.repository === repository && !item.draft && !item.prerelease && item.make_latest !== 'false');
}

/**
 * BODY parsed as JSON, or an empty object for an empty or unreadable body, or
 * one that is not an object or an array (`null`, a number, a string): every
 * route reads fields from it.
 */
function json(body) {
  try {
    const value = JSON.parse(body.toString() || '{}');
    return typeof value === 'object' && value !== null ? value : {};
  } catch {
    return {};
  }
}

/**
 * A path with a `%` that is not followed by two hexadecimal digits. GitHub
 * refuses one before any route sees it, on every path: a 400 with the body
 * INVALID_REQUEST (asked of api.github.com, `/repos/cli/cli/releases/tags/%E0%A4%A`,
 * `/repos/cli/cli/git/ref/tags/%ZZ` and `/repos/cli/cli/branches/%ZZ` all
 * answer it). Escapes that are well formed but are not UTF-8 (`%E0%A4`)
 * reach the route, and name nothing: a 404.
 */
const MALFORMED_ESCAPE = /%(?![0-9A-Fa-f]{2})/;
const INVALID_REQUEST = { message: 'You have sent an invalid request. Please do not send this request again.', documentation_url: 'https://developer.github.com/v3/' };

/**
 * GitHub's 422 for one field that fails validation, the shape octokit and gh
 * read: `message` is always `Validation Failed`, and `errors` says which
 * resource, field and code. DOCUMENTATION is the route's page in the REST
 * documentation, which GitHub names beside it.
 */
function validationFailed(resource, field, code, documentation) {
  return { message: 'Validation Failed', errors: [{ resource, code, field }], documentation_url: `https://docs.github.com/rest/${documentation}`, status: '422' };
}

/**
 * GitHub's 422 for a rule that is not one field's format: `code` custom, and
 * a MESSAGE that says what was refused, on FIELD when there is one.
 */
function validationCustom(resource, message, documentation, field) {
  return { message: 'Validation Failed', errors: [{ resource, code: 'custom', ...(field ? { field } : {}), message }], documentation_url: `https://docs.github.com/rest/${documentation}`, status: '422' };
}

/** The fields a release create may set; never its id, repository or assets. */
const CREATABLE = ['tag_name', 'target_commitish', 'name', 'body', 'draft', 'prerelease', 'make_latest', 'discussion_category_name', 'generate_release_notes'];

/**
 * The fields a release update may set (`PATCH /repos/{owner}/{repo}/releases/{id}`
 * in the REST documentation): CREATABLE without generate_release_notes, which
 * only a create reads. Never its id, repository, assets or upload_url.
 */
const UPDATABLE = CREATABLE.filter((field) => field !== 'generate_release_notes');

/** The fields of FIELDS that ALLOWED names. */
function only(fields, allowed) {
  return Object.fromEntries(Object.entries(fields).filter(([key]) => allowed.includes(key)));
}

/**
 * Whether a tree entry's path, FILE, is one git can hold: every component non-empty
 * and none of `.`, `..` or `.git` (any case), so no absolute path and no
 * climb out of the tree. git refuses to write a tree that breaks this (its
 * fsck checks hasDot, hasDotdot, hasDotgit and fullPathname).
 */
function treePath(file) {
  return typeof file === 'string' && file.split('/').every((part) => part !== '' && part !== '.' && part !== '..' && part.toLowerCase() !== '.git');
}

/** The items of LIST that belong to REPOSITORY, without the repository field. */
function belonging(list, repository) {
  return list.filter((item) => item.repository === repository).map(({ repository: _, ...rest }) => rest);
}

/**
 * One repository's flat view of STATE, what assert-run.mjs reads: REFS (its
 * refs, from the bare repository, without the leading `refs/`), its releases
 * as `{ tag, name, draft, prerelease, assets: [names] }`, and its pushes,
 * dispatches, runs, pulls, SARIF uploads and CodeQL databases.
 */
export function repositoryView(state, repository, refs) {
  return {
    refs,
    releases: belonging(state.releases, repository).map((release) => ({
      tag: release.tag_name,
      name: release.name ?? '',
      draft: Boolean(release.draft),
      prerelease: Boolean(release.prerelease),
      assets: (release.assets ?? []).map((asset) => asset.name),
    })),
    pushes: belonging(state.pushes, repository),
    dispatches: belonging(state.dispatches, repository),
    runs: belonging(state.runs, repository),
    pulls: belonging(state.pulls, repository),
    sarifs: belonging(state.sarifs, repository),
    databases: belonging(state.databases, repository),
  };
}

/** The moment every release and asset the fake makes is stamped with, unless a seed names one. */
const RELEASE_TIME = '2026-01-01T00:00:00Z';

/** The account every release is authored and every asset uploaded by, unless a seed names one. */
const RELEASE_AUTHOR = { login: 'github-actions[bot]', id: 41898282, node_id: 'MDM6Qm90NDE4OTgyODI=', type: 'Bot', site_admin: false };

/**
 * The tag a draft's URLs name in place of its tag_name, which it does not
 * hold until it is published: GitHub's `untagged-` and 20 hexadecimal digits
 * (`https://github.com/<owner>/<repository>/releases/tag/untagged-4e1d...`,
 * the form seen in draft releases' html_url and browser_download_url; the
 * digits are GitHub's own, so here a hash of the repository and the release
 * id, stable for the draft's life).
 */
export function untaggedName(release) {
  return `untagged-${createHash('sha1').update(`${release.repository}#${release.id}`).digest('hex').slice(0, 20)}`;
}

/**
 * A release as the REST API shows it, with every field GitHub always sends.
 * gh release view dereferences `published_at` of a release that is not a draft
 * (pkg/cmd/release/view/view.go:188, gh 2.105.0), so it is null only for a draft.
 */
function releaseView(release) {
  const [owner, name] = release.repository.split('/');
  const api = `https://api.github.com/repos/${release.repository}`;
  const createdAt = release.created_at ?? RELEASE_TIME;
  const author = release.author ?? RELEASE_AUTHOR;
  // A draft's page and downloads name its untagged form until it is published.
  const shownTag = release.draft ? untaggedName(release) : release.tag_name;
  return {
    url: `${api}/releases/${release.id}`,
    assets_url: `${api}/releases/${release.id}/assets`,
    upload_url: `https://uploads.github.com/repos/${release.repository}/releases/${release.id}/assets{?name,label}`,
    html_url: `https://github.com/${owner}/${name}/releases/tag/${shownTag}`,
    id: release.id,
    node_id: `RE_${release.id}`,
    author,
    tag_name: release.tag_name,
    target_commitish: release.target_commitish ?? 'main',
    name: release.name ?? '',
    body: release.body ?? '',
    draft: Boolean(release.draft),
    prerelease: Boolean(release.prerelease),
    immutable: Boolean(release.immutable),
    created_at: createdAt,
    published_at: release.draft ? null : (release.published_at ?? createdAt),
    tarball_url: `${api}/tarball/${release.tag_name}`,
    zipball_url: `${api}/zipball/${release.tag_name}`,
    assets: (release.assets ?? []).map((asset) => ({
      url: `${api}/releases/assets/${asset.id}`,
      id: asset.id,
      node_id: `RA_${asset.id}`,
      name: asset.name,
      label: asset.label ?? '',
      uploader: asset.uploader ?? author,
      content_type: asset.content_type ?? 'application/octet-stream',
      state: 'uploaded',
      size: asset.size,
      download_count: asset.download_count ?? 0,
      created_at: asset.created_at ?? createdAt,
      updated_at: asset.updated_at ?? asset.created_at ?? createdAt,
      browser_download_url: `https://github.com/${owner}/${name}/releases/download/${shownTag}/${asset.name}`,
    })),
  };
}

/** A workflow run as the REST API shows it. */
function runView(run) {
  return {
    id: run.id,
    name: run.workflow,
    path: `.github/workflows/${run.workflow}`,
    workflow_id: workflowId(run.workflow),
    head_sha: run.head_sha,
    head_branch: run.head_branch ?? 'main',
    event: run.event ?? 'push',
    status: run.status,
    conclusion: run.conclusion ?? null,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
  };
}

/** The conclusions of a finished run whose failed jobs can be re-run. */
const RERUNNABLE = ['failure', 'cancelled', 'timed_out'];
const RERUN_DOCUMENTATION = 'https://docs.github.com/rest/actions/workflow-runs#re-run-failed-jobs-from-a-workflow-run';
const DISPATCH_DOCUMENTATION = 'https://docs.github.com/rest/actions/workflows#create-a-workflow-dispatch-event';

/** A workflow as the REST API shows it, by its file name. */
function workflowView(file) {
  return { id: workflowId(file), name: file, path: `.github/workflows/${file}`, state: 'active' };
}

/** A YAML line without its comment: a `#` at the start or after a space opens one. */
function uncommented(line) {
  return line.replace(/(?:^|\s)#.*$/, '');
}

/** The indentation of LINE, in characters. */
function indentOf(line) {
  return /^\s*/.exec(line)[0].length;
}

/**
 * The keys of the YAML block mapping in LINES (comment-free and non-blank),
 * its keys at the first line's indentation: each key to `{ value, children }`,
 * VALUE what follows its colon on its own line and CHILDREN the lines more
 * indented than it, up to the next key. A sequence item at the keys' level
 * belongs to the key before it when that key has no value on its line (YAML's
 * `options:` over `- a` at one indentation); any other line at that level
 * that is not a key is no key and takes no children.
 */
function blockMapping(lines) {
  const keys = new Map();
  const indent = lines.length > 0 ? indentOf(lines[0]) : 0;
  let current = null;
  for (const line of lines) {
    if (indentOf(line) > indent || (/^\s*-(?:\s|$)/.test(line) && current?.value === '')) {
      current?.children.push(line);
      continue;
    }
    const key = /^\s*(["']?)([^"':\s][^"':]*?)\1\s*:(?:\s+(.*))?$/.exec(line);
    current = key ? { value: (key[3] ?? '').trim(), children: [] } : null;
    if (key) keys.set(key[2], current);
  }
  return keys;
}

/** TEXT trimmed, without the quotes around it when it is a quoted YAML scalar. */
function unquoted(text) {
  return text.trim().replace(/^(["'])(.*)\1$/, '$2');
}

/**
 * The options of a choice input's `options:` key, FIELD (`{ value, children }`
 * from blockMapping): a flow sequence on its line (`[internal, beta]`) or a
 * block sequence under it (`- internal`), each unquoted; none without one.
 */
function optionsOf(field) {
  if (!field) return [];
  const flow = /^\[(.*)\]$/.exec(field.value);
  const items = flow ? flow[1].split(',') : field.children.map((line) => line.replace(/^\s*-\s*/, ''));
  return items.map(unquoted).filter((item) => item !== '');
}

/**
 * Whether VALUE may be given for the dispatch input INPUT
 * (workflowDispatchInputs): one of its options for a choice, true or false
 * for a boolean (a JSON boolean or its string, as gh's `-f` sends it), any
 * value for another type.
 */
export function allowedInput(input, value) {
  if (input.type === 'choice') return input.options.includes(String(value));
  if (input.type === 'boolean') return ['true', 'false'].includes(String(value));
  return true;
}

/** A flow value the fake reads as an empty mapping: none, `{}`, `null` or `~`. */
const EMPTY_VALUE = /^(?:|\{\s*\}|null|~)$/;

/**
 * The workflow_dispatch inputs a workflow file's TEXT declares, read from the
 * top-level `on:` key without a YAML parser (the fake runs on Node alone):
 * each input's name to `{ required, defaulted, type }` (`string` when it
 * names none), with `options` for a choice (optionsOf), an empty object for the
 * trigger without inputs (`on: workflow_dispatch`, `on: [push,
 * workflow_dispatch]`, `on: { workflow_dispatch: {} }`, a `- workflow_dispatch`
 * item, `workflow_dispatch:` alone or with `inputs: {}`), or null when the
 * workflow does not declare the trigger. The inputs are read in the block form
 * every workflow here and in the template writes them (`inputs:`, a key per
 * input, `required:`, `default:`, `type:` and `options:` under it); inputs written in flow form
 * (`workflow_dispatch: { inputs: ... }`) throw, so the dispatch fails loudly
 * (a 500) instead of judging inputs it cannot read.
 */
export function workflowDispatchInputs(text) {
  const lines = text.split(/\r?\n/).map(uncommented).filter((line) => line.trim() !== '');
  const at = lines.findIndex((line) => /^(?:on|"on"|'on')\s*:/.test(line));
  if (at < 0) return null;
  const unreadable = () => {
    throw new Error('the fake reads workflow_dispatch inputs only in block form');
  };
  const inline = lines[at].slice(lines[at].indexOf(':') + 1).trim();
  if (inline !== '') {
    if (!/(?:^|[\s[{,])workflow_dispatch(?:$|[\s\]},:])/.test(inline)) return null;
    return /\binputs\b/.test(inline) ? unreadable() : {};
  }
  const children = [];
  for (const line of lines.slice(at + 1)) {
    if (!/^(?:\s|-(?:\s|$))/.test(line)) break;
    children.push(line);
  }
  if (children.some((line) => indentOf(line) === indentOf(children[0]) && /^\s*-\s+["']?workflow_dispatch["']?\s*$/.test(line))) return {};
  const trigger = blockMapping(children).get('workflow_dispatch');
  if (!trigger) return null;
  if (!EMPTY_VALUE.test(trigger.value)) return /\binputs\b/.test(trigger.value) ? unreadable() : {};
  const inputs = blockMapping(trigger.children).get('inputs');
  if (!inputs) return {};
  if (!EMPTY_VALUE.test(inputs.value)) unreadable();
  return Object.fromEntries(
    [...blockMapping(inputs.children)].map(([name, input]) => {
      const fields = blockMapping(input.children);
      const type = unquoted(fields.get('type')?.value ?? 'string');
      const declared = { required: /^(?:true|True|TRUE)$/.test(fields.get('required')?.value ?? ''), defaulted: fields.has('default'), type };
      return [name, type === 'choice' ? { ...declared, options: optionsOf(fields.get('options')) } : declared];
    }),
  );
}

/**
 * Whether a workflow file's TEXT declares the workflow_dispatch trigger,
 * which GitHub requires of a workflow it is asked to dispatch
 * (workflowDispatchInputs reads it).
 */
export function declaresWorkflowDispatch(text) {
  return workflowDispatchInputs(text) !== null;
}

/** A pull request as the REST API shows it (release-please reads it this way). */
function pullRest(pull) {
  const [owner, name] = pull.repository.split('/');
  const state = pull.state ?? 'OPEN';
  return {
    number: pull.number,
    title: pull.title ?? '',
    body: pull.body ?? '',
    state: state === 'OPEN' ? 'open' : 'closed',
    draft: false,
    html_url: `https://github.com/${owner}/${name}/pull/${pull.number}`,
    head: { ref: pull.headRefName ?? '', label: `${owner}:${pull.headRefName ?? ''}` },
    base: { ref: pull.baseRefName ?? 'main' },
    labels: (pull.labels ?? []).map((label) => ({ name: label })),
    merged_at: state === 'MERGED' ? '2026-01-01T00:00:00Z' : null,
    merge_commit_sha: pull.merge_commit_sha ?? null,
  };
}

/** A full object name: the only form the object routes take, so nothing else reaches git as an argument. */
const OBJECT = /^[0-9a-f]{40}$/;

/**
 * The modes a tree entry may have (`POST /repos/{owner}/{repo}/git/trees` in the
 * REST documentation), each with the type of object its sha must name: a file,
 * an executable and a symbolic link name a blob, a subdirectory a tree, and a
 * submodule a commit of another repository, which is not checked.
 */
const TREE_MODES = { 100644: 'blob', 100755: 'blob', 120000: 'blob', '040000': 'tree', 160000: null };

/**
 * A tree object's bytes for ENTRIES (`{ name, mode, sha }`), in git's order:
 * by name, a tree's name as if it ended in a slash.
 */
export function treeBytes(entries) {
  const key = (entry) => Buffer.from(entry.mode === '40000' ? `${entry.name}/` : entry.name);
  return Buffer.concat(
    entries.toSorted((a, b) => Buffer.compare(key(a), key(b))).flatMap((entry) => [Buffer.from(`${entry.mode} ${entry.name}\0`), Buffer.from(entry.sha, 'hex')]),
  );
}

/** A pull request as gh's GraphQL queries read it. */
function pullView(pull) {
  const [owner, name] = pull.repository.split('/');
  return {
    id: `PR_${pull.repository}#${pull.number}`,
    number: pull.number,
    title: pull.title ?? '',
    body: pull.body ?? '',
    state: pull.state ?? 'OPEN',
    isDraft: false,
    url: `https://github.com/${owner}/${name}/pull/${pull.number}`,
    headRefName: pull.headRefName ?? '',
    baseRefName: pull.baseRefName ?? 'main',
    labels: { nodes: (pull.labels ?? []).map((label) => ({ name: label })), totalCount: (pull.labels ?? []).length },
    assignees: { nodes: [], totalCount: 0 },
    reviewRequests: { nodes: [], totalCount: 0 },
    projectCards: { nodes: [], totalCount: 0 },
    projectItems: { nodes: [], totalCount: 0 },
    milestone: null,
  };
}

/**
 * The API handler over STATE: `(req, res, body) => boolean`, BODY the request
 * body as a Buffer. It answers and logs through LOG (the fake's entry shape)
 * and returns true, or returns false for a route it does not declare.
 * REPOSITORY(owner, name) gives a bare repository's directory, or null when
 * it is not there: `<owner>/<name>.git` as spelled on disk, matched
 * regardless of case (repositoryDirectory); GIT(dir, args) runs git there and resolves to `{ code,
 * stdout, stderr }` (fake-github.mjs passes its own runner). The refs and the
 * two routes actions/checkout asks are answered from the repository.
 */
export function createApi(state, log, { repository = () => null, git: runGit, authority = createAuthority() } = {}) {
  /**
   * The canonical `[owner, name]` of the repository OWNER/NAME names in any
   * case, as spelled on disk; null when it is not there. Every route and
   * GraphQL operation resolves its repository through it, so a request in
   * another case reaches the same directory and the same state, and every
   * answer names the repository as it was created.
   */
  const canonical = (owner, name) => {
    const dir = repository(owner, name);
    return dir ? repositoryName(dir).split('/') : null;
  };
  // A seed may spell a repository in another case: its items are keyed by the
  // canonical name from the start, as every item a route adds is.
  for (const key of ['releases', 'runs', 'dispatches', 'pulls', 'pushes', 'sarifs', 'databases']) {
    for (const item of state[key] ?? []) {
      const found = typeof item.repository === 'string' && canonical(...item.repository.split('/'));
      if (found) item.repository = found.join('/');
    }
  }
  /**
   * RUNGIT, except that an argument holding a NUL byte, which no program can
   * be given, fails as git does on a name it cannot read (exit 128): a ref,
   * tag or message with one is then refused like any other bad value.
   */
  const git = (dir, args) =>
    args.some((arg) => arg.includes('\0')) ? Promise.resolve({ code: 128, stdout: Buffer.alloc(0), stderr: 'an argument holds a NUL byte' }) : runGit(dir, args);
  /** Git's trimmed output for ARGS in DIR; throws, naming the command, when it fails. */
  const gitValue = async (dir, args) => {
    const result = await git(dir, args);
    if (result.code !== 0) throw new Error(`git ${args[0]} exited ${result.code}: ${result.stderr}`);
    return result.stdout.toString().trim();
  };
  /** The sha REF names in DIR, or null when it is not there or is not a ref name. */
  const refSha = async (dir, ref) => {
    if ((await git(dir, ['check-ref-format', ref])).code !== 0) return null;
    const found = await git(dir, ['rev-parse', '--verify', '--quiet', ref]);
    return found.code === 0 ? found.stdout.toString().trim() : null;
  };

  /** The commit REF (a ref name) peels to in DIR, or null when it is not there or is not a ref name. */
  const commitOf = async (dir, ref) => {
    if ((await git(dir, ['check-ref-format', ref])).code !== 0) return null;
    const found = await git(dir, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
    return found.code === 0 ? found.stdout.toString().trim() : null;
  };
  /** The type of the object SHA in DIR (`commit`, `tag`, `tree`, `blob`), or empty when it is not there. */
  const typeOf = async (dir, sha) => (await git(dir, ['cat-file', '-t', sha])).stdout.toString().trim();
  /** Whether the object SHA in DIR is of TYPE. */
  const isType = async (dir, sha, type) => OBJECT.test(sha) && (await typeOf(dir, sha)) === type;
  /** A ref as the refs routes show it: an annotated tag's object is the tag, `type: 'tag'`. */
  const refView = async (dir, ref, sha) => ({ ref, object: { sha, type: await typeOf(dir, sha) } });
  /** Write BYTES as an object of TYPE into DIR, through a file (the runner has no stdin); its sha. */
  const writeObject = async (dir, type, bytes) => {
    const scratch = mkdtempSync(path.join(tmpdir(), 'fake-github-object-'));
    try {
      const file = path.join(scratch, 'object');
      writeFileSync(file, bytes);
      return await gitValue(dir, ['hash-object', '-w', '-t', type, file]);
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  };
  /** Write the tree of FILES (path to `{ mode, sha }`) into DIR, subtrees first; its sha. */
  const writeTree = async (dir, files) => {
    const entries = [];
    const subtrees = new Map();
    for (const [file, entry] of files) {
      const slash = file.indexOf('/');
      if (slash < 0) {
        entries.push({ name: file, ...entry });
        continue;
      }
      const name = file.slice(0, slash);
      if (!subtrees.has(name)) subtrees.set(name, new Map());
      subtrees.get(name).set(file.slice(slash + 1), entry);
    }
    for (const [name, sub] of subtrees) entries.push({ name, mode: '40000', sha: await writeTree(dir, sub) });
    return writeObject(dir, 'tree', treeBytes(entries));
  };
  /** The `ls-tree -z` entries of TREE in DIR, every level when RECURSIVE: `{ path, mode, type, sha }`. */
  const listTree = async (dir, tree, recursive) => {
    const listing = await gitValue(dir, ['ls-tree', '-z', ...(recursive ? ['-r', '-t'] : []), tree]);
    return listing
      .split('\0')
      .filter(Boolean)
      .map((line) => {
        const tab = line.indexOf('\t');
        const [mode, type, sha] = line.slice(0, tab).split(' ');
        return { path: line.slice(tab + 1), mode, type, sha };
      });
  };

  /** Workflow ids gh has been given, as `<owner>/<repository>#<id>`, back to their file names. */
  const workflows = new Map();

  // The last release and asset ids given. GitHub never gives an id twice, so
  // a new one is above every id given before, a deleted one's too, and above
  // every id the state holds (a seed's).
  let lastReleaseId = 0;
  let lastAssetId = 0;
  const newReleaseId = () => (lastReleaseId = Math.max(lastReleaseId, ...state.releases.map((item) => item.id)) + 1);
  const newAssetId = () => (lastAssetId = Math.max(lastAssetId, ...state.releases.flatMap((item) => item.assets ?? []).map((asset) => asset.id)) + 1);

  // A release create or edit checks the tags and releases, then awaits git
  // before it writes: two at once for one tag would both pass the check. So
  // they run one at a time, each after the last has settled.
  let releaseWrites = Promise.resolve();
  const oneAtATime = (task) => {
    const run = releaseWrites.then(task);
    releaseWrites = Promise.allSettled([run]);
    return run;
  };
  /**
   * The commit a release's TARGET names in DIR: a branch name or a full
   * commit sha ("Can be any branch or commit SHA", the REST documentation),
   * the default branch when there is none; null when it names no commit.
   * Never any other revision expression (`main~1`, `@`).
   */
  const targetCommit = async (dir, target) => {
    if (target === undefined || target === null) return defaultTip(dir);
    if (typeof target !== 'string') return null;
    if (OBJECT.test(target)) return (await isType(dir, target, 'commit')) ? target : null;
    return commitOf(dir, `refs/heads/${target}`);
  };
  /** The commit of DIR's default branch (its HEAD), or null when the branch has none. */
  const defaultTip = async (dir) => commitOf(dir, await gitValue(dir, ['symbolic-ref', 'HEAD']));
  /**
   * GitHub's workflows rule (workflowChange) for a ref GRANT's token creates
   * or moves in DIR to TARGET, from OLD when it moves one: a Forbidden naming
   * the workflow file when the token has no `workflows: write` and TARGET's
   * workflow files differ from the default branch's tip, or the move or a
   * commit no ref holds removes one. A token not judged (GRANT null) may.
   */
  const checkWorkflows = async (grant, dir, target, old = null) => {
    if (!grant || allows(grant.permissions, 'workflows')) return;
    const file = await workflowChange(git, dir, target, await defaultTip(dir), { old });
    if (file) throw new Forbidden(grant.who, 'workflows', `${grant.who}: ${workflowRefusal(file)}`);
  };
  /**
   * Make RELEASE's tag in DIR at its target_commitish when the repository
   * lacks it (its tag name already checked); false when the target names no
   * commit. GRANT's token is held to the workflows rule (checkWorkflows), as
   * a tag the release makes is a new ref; a tag that is there is made by no one.
   */
  const makeTag = async (dir, release, grant) => {
    const tag = `refs/tags/${release.tag_name}`;
    if (await refSha(dir, tag)) return true;
    const commit = await targetCommit(dir, release.target_commitish);
    if (!commit) return false;
    await checkWorkflows(grant, dir, commit);
    await gitValue(dir, ['update-ref', tag, commit, '']);
    return true;
  };

  const handle = async (req, res, body) => {
    const host = hostOf(req);
    const queryAt = req.url.indexOf('?');
    const pathname = queryAt < 0 ? req.url : req.url.slice(0, queryAt);
    const parameters = new URLSearchParams(queryAt < 0 ? '' : req.url.slice(queryAt + 1));
    const write = !['GET', 'HEAD'].includes(req.method);
    const anonymousWrite = write && !hasCredentials(req.headers.authorization);
    const grant = write && !anonymousWrite ? await authority.judge(req) : null;
    const answer = (status, value, outcome = status === 404 ? 'not-found' : 'served', headers = {}) => {
      const text = value === undefined ? '' : JSON.stringify(value);
      res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(text), ...headers });
      res.end(text);
      log({ service: 'github', host, method: req.method, path: req.url, status, outcome, ...(grant ? { job: grant.who } : {}) });
      return true;
    };
    const notFound = () => answer(404, { message: 'Not Found' });
    /**
     * MATCHED, a declared route; a write to it without credentials, or by a
     * token without SCOPE (createAuthority), goes no further.
     */
    const declared = (matched, scope) => {
      if (matched && anonymousWrite) throw UNAUTHENTICATED;
      if (matched && grant && !allows(grant.permissions, scope)) throw new Forbidden(grant.who, scope);
      return matched;
    };
    /**
     * ITEMS a page at a time, as GitHub's REST lists give them: `per_page` of
     * them (30 unless asked, 100 at most) on page `page` (from 1), past the
     * last page none, and a Link header naming the next and last pages, and
     * the first and previous ones past the first, when there is more than one
     * page. WRAP makes the body of a page.
     */
    const paged = (items, wrap = (page) => page) => {
      const perPage = Math.min(Math.max(Math.trunc(Number(parameters.get('per_page'))) || 30, 1), 100);
      const page = Math.max(Math.trunc(Number(parameters.get('page'))) || 1, 1);
      const last = Math.max(Math.ceil(items.length / perPage), 1);
      const at = (number) => {
        const query = new URLSearchParams(parameters);
        query.set('per_page', String(perPage));
        query.set('page', String(number));
        return `<https://api.github.com${pathname}?${query}>`;
      };
      const links = [];
      if (page < last) links.push(`${at(page + 1)}; rel="next"`, `${at(last)}; rel="last"`);
      if (page > 1) links.push(`${at(1)}; rel="first"`, `${at(Math.min(page - 1, last))}; rel="prev"`);
      return answer(200, wrap(items.slice((page - 1) * perPage, page * perPage)), undefined, links.length > 0 ? { link: links.join(', ') } : {});
    };
    /** A declared route of METHOD and PATTERN, its owner and repository made canonical when the repository is there. */
    const on = (method, pattern, scope) => {
      const matched = declared(req.method === method ? new RegExp(`${REPO}${pattern}$`).exec(pathname) : null, scope);
      const found = matched && canonical(matched[1], matched[2]);
      if (found) [matched[1], matched[2]] = found;
      return matched;
    };
    let route;

    if ((host === 'api.github.com' || host === 'uploads.github.com') && MALFORMED_ESCAPE.test(pathname)) return answer(400, INVALID_REQUEST);

    const full = (match) => `${match[1]}/${match[2]}`;
    const releaseIn = (match, test) => state.releases.find((item) => item.repository === full(match) && test(item));

    if (host === 'uploads.github.com') {
      // gh release upload, scripts/release/release-assets.sh:172.
      // The release is the one of that id in the repository the path names:
      // the same id through another repository is a 404, as on GitHub.
      if ((route = on('POST', '/releases/(\\d+)/assets', 'contents'))) {
        const release = releaseIn(route, (item) => item.id === Number(route[3]));
        if (!release) return notFound();
        // GitHub refuses a second asset of one name, and one with no name, as
        // invalid: a 422 with the resource, field and code in its errors. The
        // name is the one it renames the file to (assetName), and the
        // Content-Type header, which the documentation says is required, is
        // the asset's content_type.
        const name = assetName(parameters.get('name') ?? '');
        const contentType = req.headers['content-type'];
        release.assets ??= [];
        if (!name) return answer(422, validationFailed('ReleaseAsset', 'name', 'missing_field', 'releases/assets#upload-a-release-asset'));
        if (!contentType) return answer(422, validationFailed('ReleaseAsset', 'content_type', 'missing_field', 'releases/assets#upload-a-release-asset'));
        if (release.assets.some((asset) => asset.name === name)) {
          return answer(422, validationFailed('ReleaseAsset', 'name', 'already_exists', 'releases/assets#upload-a-release-asset'));
        }
        const asset = { id: newAssetId(), name, content_type: contentType, size: body.length, data: body.toString('base64') };
        release.assets.push(asset);
        return answer(201, releaseView(release).assets.at(-1));
      }
      // github/codeql-action/analyze@v4 (bf58c2a, .github/workflows/check-code-scanning.yml),
      // lib/entry-points.js of v4 in the mirror: on the default branch,
      // cleanupAndUploadDatabases (:188042, called at :190582) sends each
      // language's zipped database through uploadBundledDatabase (:188171),
      // `POST /repos/:owner/:repo/code-scanning/codeql/databases/:language?name=:name&commit_oid=:commit_oid`
      // (:188183) on uploads.<host>, retrying four times with a backoff of
      // 15 s and up when it fails. GitHub keeps one database per language, so
      // an upload replaces the language's last, and answers it as its
      // databases API lists it.
      if ((route = on('POST', '/code-scanning/codeql/databases/([^/]+)', 'security-events'))) {
        if (!repository(route[1], route[2])) return notFound();
        const name = parameters.get('name');
        if (!name) return answer(422, { message: 'Validation Failed: name is required' });
        const language = route[3];
        const repositoryName = `${route[1]}/${route[2]}`;
        const kept = state.databases.filter((item) => !(item.repository === repositoryName && item.language === language));
        const database = { repository: repositoryName, id: nextId(state.databases), language, name, commit_oid: parameters.get('commit_oid') ?? '', size: body.length };
        state.databases = [...kept, database];
        return answer(201, {
          id: database.id,
          name,
          language,
          uploader: { login: 'github-actions[bot]' },
          content_type: req.headers['content-type'] ?? 'application/zip',
          size: database.size,
          created_at: '2026-01-01T00:00:00Z',
          updated_at: '2026-01-01T00:00:00Z',
          url: `https://api.github.com/repos/${repositoryName}/code-scanning/codeql/databases/${language}`,
          commit_oid: database.commit_oid,
        });
      }
      return false;
    }
    if (host !== 'api.github.com') return false;

    // gh pr view, gh pr edit (scripts/release/pr-store-notes.sh:87, :144),
    // gh pr list (scripts/release/resolve-version.sh:137) and gh release list
    // (scripts/ota/baseline.sh:27) ask GraphQL.
    if (declared(req.method === 'POST' && pathname === '/graphql', graphqlScope(json(body)))) return graphql(state, json(body), answer, { repository, canonical, git, commitOf });

    // actions/checkout, before it clones: the repository and its hash algorithm.
    if ((route = on('GET', '(/hash-algorithm)?'))) {
      const dir = repository(route[1], route[2]);
      if (!dir) return notFound();
      return answer(
        200,
        route[3]
          ? { hash_algorithm: await gitValue(dir, ['rev-parse', '--show-object-format']) }
          : { full_name: `${route[1]}/${route[2]}`, default_branch: await gitValue(dir, ['symbolic-ref', '--short', 'HEAD']), private: false },
      );
    }

    // git refs, kept in the bare repository: scripts/lib/common.sh:372 reads
    // one (404 when it is not there), scripts/release/reserve-tag.sh:37
    // creates one (422 when it is), scripts/release/unreserve-tag.sh:13 and gh
    // release delete --cleanup-tag (scripts/release/release-assets.sh:318)
    // delete one.
    if ((route = on('GET', '/git/ref/(.+)'))) {
      const dir = repository(route[1], route[2]);
      const ref = refName(route[3]);
      const sha = dir && (await refSha(dir, ref));
      return sha ? answer(200, await refView(dir, ref, sha)) : notFound();
    }
    if ((route = on('POST', '/git/refs', 'contents'))) {
      const dir = repository(route[1], route[2]);
      if (!dir) return notFound();
      // GitHub takes a ref only as `refs/<kind>/<name>`: one that does not start
      // with refs, or has fewer than two slashes, is refused.
      const { ref, sha } = json(body);
      const valid =
        typeof ref === 'string' && /^refs\/[^/]+\/./.test(ref) && typeof sha === 'string' && OBJECT.test(sha) && (await git(dir, ['check-ref-format', ref])).code === 0;
      if (!valid) return answer(422, { message: 'Invalid request' });
      if (await refSha(dir, ref)) return answer(422, { message: 'Reference already exists' });
      await checkWorkflows(grant, dir, sha);
      if ((await git(dir, ['update-ref', ref, sha, ''])).code !== 0) return answer(422, { message: 'Object does not exist' });
      return answer(201, await refView(dir, ref, sha));
    }
    if ((route = on('DELETE', '/git/refs/(.+)', 'contents'))) {
      const dir = repository(route[1], route[2]);
      const ref = refName(route[3]);
      if (!dir || !(await refSha(dir, ref))) return answer(422, { message: 'Reference does not exist' });
      // GitHub never deletes the default branch; a push that tries is refused
      // by git itself (receive.denyDeleteCurrent).
      if (ref === (await gitValue(dir, ['symbolic-ref', 'HEAD']))) return answer(422, { message: 'Cannot delete the default branch' });
      await gitValue(dir, ['update-ref', '-d', ref]);
      return answer(204);
    }

    // The release list, newest first. fastlane asks it of fastlane/fastlane,
    // not a seeded repository, when rubygems names a newer fastlane than the
    // one running (fastlane 2.241.2, fastlane_core/lib/fastlane_core/update_checker/changelog.rb:28,
    // Changelog.releases, from update_checker.rb:69), and prints each release
    // whose tag_name is newer than it. A small fixed answer serves it: one
    // release, the pinned version, so there is nothing newer to print.
    if ((route = on('GET', '/releases'))) {
      if (full(route) === 'fastlane/fastlane') return answer(200, [releaseView({ id: 1, repository: 'fastlane/fastlane', tag_name: FASTLANE_VERSION, name: FASTLANE_VERSION })]);
      if (!repository(route[1], route[2])) return notFound();
      return paged(state.releases.filter((item) => item.repository === full(route)).toReversed().map(releaseView));
    }
    // Releases. gh release view, download, upload, edit and delete look a
    // release up by its tag first: scripts/release/release-assets.sh:114,
    // :339, :359, scripts/release/release-body.sh:23,
    // scripts/security/binaries-fetch.sh:27, :34,
    // scripts/release/release-assets-fetch.sh:29, scripts/ota/baseline.sh:38.
    // This route gives a published release alone ("Get a published release
    // with the specified tag", the REST documentation): a draft is a 404
    // here, and gh finds it through GraphQL's RepositoryReleaseByTag and then
    // GET /releases/{id} (cli/cli v2.105.0, pkg/cmd/release/shared/fetch.go,
    // fetchDraftRelease).
    if ((route = on('GET', '/releases/tags/(.+)'))) {
      let tag;
      try {
        tag = decodeURIComponent(route[3]);
      } catch {
        return notFound();
      }
      const release = releaseIn(route, (item) => item.tag_name === tag && !item.draft);
      return release ? answer(200, releaseView(release)) : notFound();
    }
    if ((route = on('GET', '/releases/(\\d+)'))) {
      const release = releaseIn(route, (item) => item.id === Number(route[3]));
      return release ? answer(200, releaseView(release)) : notFound();
    }
    /** Whether NAME is a tag name git takes, in DIR. */
    const validTag = async (dir, name) => typeof name === 'string' && name !== '' && (await git(dir, ['check-ref-format', `refs/tags/${name}`])).code === 0;
    const cannotMakeTag = (release) => answer(422, { message: `Validation Failed: target_commitish names no commit to make tag ${release.tag_name} at` });
    // gh release create, scripts/release/release-assets.sh:260. A release
    // that is not a draft makes its tag at target_commitish (the default
    // branch by default) when the repository lacks it; a draft makes none.
    // Only a published release holds its tag: two drafts may name one
    // tag_name, and a release may name a draft's, but none may name the tag
    // of a published release (GitHub's 422 already_exists; that a draft on a
    // published release's tag is refused too is the conservative reading,
    // not confirmed).
    /** The release of the repository ROUTE names, other than EXCEPT, that holds the tag NAME: a published one. */
    const holder = (match, name, except) => releaseIn(match, (item) => item !== except && !item.draft && item.tag_name === name);
    if ((route = on('POST', '/releases', 'contents'))) {
      const dir = repository(route[1], route[2]);
      if (!dir) return notFound();
      return oneAtATime(async () => {
        const fields = only(json(body), CREATABLE);
        if (!fields.tag_name) return answer(422, { message: 'tag_name is required' });
        if (!(await validTag(dir, fields.tag_name))) return answer(422, validationFailed('Release', 'tag_name', 'invalid', 'releases/releases#create-a-release'));
        if (holder(route, fields.tag_name)) {
          return answer(422, validationFailed('Release', 'tag_name', 'already_exists', 'releases/releases#create-a-release'));
        }
        if (!fields.draft && !(await makeTag(dir, fields, grant))) return cannotMakeTag(fields);
        const release = { id: newReleaseId(), repository: full(route), ...fields, assets: [] };
        state.releases.push(release);
        return answer(201, releaseView(release));
      });
    }
    // gh release edit, scripts/release/release-assets.sh:251, :307, :327, :344.
    // An edit that publishes a draft, or moves a published release to another
    // tag, makes that tag as a create does; a tag another published release
    // of the repository holds is refused, as on a create: so of two drafts of
    // one tag_name the first published takes the tag, and publishing the
    // second is GitHub's 422 already_exists.
    if ((route = on('PATCH', '/releases/(\\d+)', 'contents'))) {
      const dir = repository(route[1], route[2]);
      const release = releaseIn(route, (item) => item.id === Number(route[3]));
      if (!dir || !release) return notFound();
      return oneAtATime(async () => {
        const fields = only(json(body), UPDATABLE);
        const next = { ...release, ...fields };
        const moved = next.tag_name !== release.tag_name;
        const publishes = !next.draft && (Boolean(release.draft) || moved);
        if (moved && !(await validTag(dir, next.tag_name))) return answer(422, validationFailed('Release', 'tag_name', 'invalid', 'releases/releases#update-a-release'));
        if ((moved || publishes) && holder(route, next.tag_name, release)) {
          return answer(422, validationFailed('Release', 'tag_name', 'already_exists', 'releases/releases#update-a-release'));
        }
        if (publishes && !(await makeTag(dir, next, grant))) return cannotMakeTag(next);
        Object.assign(release, fields);
        return answer(200, releaseView(release));
      });
    }
    // gh release delete, scripts/release/release-assets.sh:318.
    if ((route = on('DELETE', '/releases/(\\d+)', 'contents'))) {
      const release = releaseIn(route, (item) => item.id === Number(route[3]));
      if (!release) return notFound();
      state.releases.splice(state.releases.indexOf(release), 1);
      return answer(204);
    }
    // An asset: gh release download fetches it (scripts/release/release-assets.sh:282,
    // scripts/release/release-assets-fetch.sh:29, scripts/security/binaries-fetch.sh:34,
    // scripts/ota/baseline.sh:38), gh release upload --clobber deletes the one
    // it replaces (scripts/release/release-assets.sh:172). Its bytes only
    // when asked for with `Accept: application/octet-stream`, as gh does
    // (cli/cli v2.105.0, pkg/cmd/release/download/download.go); its JSON
    // otherwise, as GitHub answers.
    const assetIn = (match) => {
      const id = Number(match[3]);
      const release = releaseIn(match, (item) => (item.assets ?? []).some((asset) => asset.id === id));
      return release && { release, asset: release.assets.find((asset) => asset.id === id) };
    };
    if ((route = on('GET', '/releases/assets/(\\d+)'))) {
      const found = assetIn(route);
      if (!found) return notFound();
      if (!(req.headers.accept ?? '').includes('application/octet-stream')) {
        return answer(200, releaseView(found.release).assets.find((asset) => asset.id === found.asset.id));
      }
      const data = Buffer.from(found.asset.data ?? '', 'base64');
      res.writeHead(200, { 'content-type': found.asset.content_type ?? 'application/octet-stream', 'content-length': data.length });
      res.end(data);
      log({ service: 'github', host, method: req.method, path: req.url, status: 200, outcome: 'served' });
      return true;
    }
    if ((route = on('DELETE', '/releases/assets/(\\d+)', 'contents'))) {
      const found = assetIn(route);
      if (!found) return notFound();
      found.release.assets.splice(found.release.assets.indexOf(found.asset), 1);
      return answer(204);
    }

    // Actions. scripts/ci/cancel-runs.sh:19 lists runs by head_sha and status.
    const runsIn = (match) => state.runs.filter((run) => run.repository === full(match));
    /** RUNS as a runs list answers them, a page at a time, total_count all of them. */
    const runList = (runs) => paged(runs.map(runView), (page) => ({ total_count: runs.length, workflow_runs: page }));
    if ((route = on('GET', '/actions/runs'))) {
      if (!repository(route[1], route[2])) return notFound();
      return runList(
        runsIn(route).filter(
          (run) => (!parameters.has('head_sha') || run.head_sha === parameters.get('head_sha')) && (!parameters.has('status') || run.status === parameters.get('status')),
        ),
      );
    }
    // gh run rerun reads the run first, scripts/release/retry.sh:39. So
    // does github/codeql-action (v4, bf58c2ac1f8060aa73f1225f461c80391348076a,
    // lib/entry-points.js:180372, getWorkflowRelativePath) for the run it is
    // part of, GITHUB_RUN_ID, to make the analysis key of the SARIF it
    // uploads (.github/workflows/check-code-scanning.yml); with no
    // workflow_url it takes the run's path (:180378). act runs every job as
    // run ACT_RUN_ID, which no seed holds, so that run is the current one: in
    // progress, at the repository's HEAD.
    const runOf = (match) => runsIn(match).find((run) => run.id === Number(match[3]));
    if ((route = on('GET', '/actions/runs/(\\d+)'))) {
      const run = runOf(route);
      if (run) return answer(200, runView(run));
      const dir = Number(route[3]) === ACT_RUN_ID && repository(route[1], route[2]);
      if (!dir) return notFound();
      const head = await gitValue(dir, ['rev-parse', 'HEAD^{commit}']);
      return answer(200, runView({ id: ACT_RUN_ID, workflow: ACT_WORKFLOW, head_sha: head, status: 'in_progress' }));
    }
    // scripts/ci/cancel-runs.sh:25. A run that has finished cannot be
    // cancelled: GitHub's 409 Conflict (the REST documentation lists it; the
    // message is GitHub's as remembered), which cancel-runs.sh logs as
    // "already finished?", and the run keeps its conclusion.
    if ((route = on('POST', '/actions/runs/(\\d+)/cancel', 'actions'))) {
      const run = runOf(route);
      if (!run) return notFound();
      if (run.status === 'completed') {
        return answer(409, { message: 'Cannot cancel a workflow run that is completed.', documentation_url: 'https://docs.github.com/rest/actions/workflow-runs#cancel-a-workflow-run', status: '409' });
      }
      Object.assign(run, { status: 'completed', conclusion: 'cancelled' });
      return answer(202, {});
    }
    // gh run rerun --failed, scripts/release/retry.sh:39. Only a finished
    // run with a job that did not succeed can have its failed jobs re-run;
    // GitHub refuses one still going, or one that succeeded, with a 403
    // (inferred, as are the messages).
    if ((route = on('POST', '/actions/runs/(\\d+)/rerun-failed-jobs', 'actions'))) {
      const run = runOf(route);
      if (!run) return notFound();
      if (run.status !== 'completed') return answer(403, { message: 'This workflow is already running', documentation_url: RERUN_DOCUMENTATION, status: '403' });
      if (!RERUNNABLE.includes(run.conclusion)) return answer(403, { message: 'This workflow run has no failed jobs to re-run', documentation_url: RERUN_DOCUMENTATION, status: '403' });
      Object.assign(run, { status: 'queued', conclusion: null, reruns: (run.reruns ?? 0) + 1 });
      return answer(201, {});
    }
    // gh workflow run and gh run list --workflow resolve the workflow by its
    // file name first: scripts/release/require-green-run.sh:65, :83,
    // scripts/release/retry.sh:29, scripts/release/dispatch-release-pr-ci.sh:43.
    // GitHub knows a workflow its default branch holds: any other file name is
    // a 404, and gh then fails.
    /** The text of the workflow FILE at REVISION in DIR, or null when it is not there. */
    const workflowText = async (dir, revision, file) => {
      const shown = await git(dir, ['cat-file', 'blob', `${revision}:.github/workflows/${file}`]);
      return shown.code === 0 ? shown.stdout.toString() : null;
    };
    if ((route = on('GET', '/actions/workflows/([^/]+\\.ya?ml)'))) {
      const dir = repository(route[1], route[2]);
      const file = route[3];
      if (!dir || (await workflowText(dir, 'HEAD', file)) === null) return notFound();
      workflows.set(`${full(route)}#${workflowId(file)}`, file);
      return answer(200, workflowView(file));
    }
    // A workflow by its id: gh run rerun (scripts/release/retry.sh:39) reads
    // the run, then its workflow for the name (cli/cli v2.105.0,
    // pkg/cmd/run/shared/shared.go GetRun, through
    // pkg/cmd/workflow/shared/shared.go GetWorkflow,
    // `repos/{owner}/{repo}/actions/workflows/{id}`), and the rerun fails when
    // it cannot ("failed to get run: HTTP 501" in publish-retry's run). The id
    // is one gh was given by file name in this repository, or the workflow of
    // one of its seeded runs.
    const workflowOf = (match) => {
      const id = Number(match[3]);
      return workflows.get(`${full(match)}#${id}`) ?? runsIn(match).find((run) => workflowId(run.workflow) === id)?.workflow;
    };
    if ((route = on('GET', '/actions/workflows/(\\d+)'))) {
      const file = workflowOf(route);
      return file ? answer(200, workflowView(file)) : notFound();
    }
    // gh run list --workflow --commit: scripts/release/require-green-run.sh:83,
    // scripts/release/retry.sh:29. A workflow it does not know is a 404.
    if ((route = on('GET', '/actions/workflows/(\\d+)/runs'))) {
      const file = workflowOf(route);
      if (!file) return notFound();
      return runList(runsIn(route).filter((run) => run.workflow === file && (!parameters.has('head_sha') || run.head_sha === parameters.get('head_sha'))));
    }
    // gh workflow run: scripts/release/require-green-run.sh:65,
    // scripts/release/dispatch-release-pr-ci.sh:43, scripts/release/dispatch-at-tag.sh:46.
    // GitHub dispatches the workflow file as it is at `ref`, a branch or tag
    // name: no `ref`, or one the repository lacks, is a 422; a file that is
    // not there at it a 404; a file without the workflow_dispatch trigger a
    // 422 (the REST documentation requires the trigger); and `inputs` must
    // be an object naming only inputs the file's workflow_dispatch declares
    // (`Unexpected inputs provided: ["x"]`, the names in a JSON array), and
    // every required input without a default (`Required input 'x' not
    // provided`), each a 422. The messages are GitHub's as remembered; the
    // required one is not confirmed against a live answer. A value given for a
    // `type: choice` input must be one of its options, and one for a `type:
    // boolean` input true or false (allowedInput): `Provided value 'x' for
    // input 'y' not in the list of allowed values`, a 422, GitHub's words for
    // a choice as remembered; that it refuses a boolean the same way is
    // inferred, a boolean input being the choice of true and false. GitHub's
    // limit of 25 inputs is on the workflow file, which a dispatch here never
    // checks.
    if ((route = on('POST', '/actions/workflows/(\\d+)/dispatches', 'actions'))) {
      const dir = repository(route[1], route[2]);
      const file = dir && workflowOf(route);
      if (!file) return notFound();
      const { ref, inputs = {} } = json(body);
      const refused = (message) => answer(422, { message, documentation_url: DISPATCH_DOCUMENTATION, status: '422' });
      if (typeof ref !== 'string' || ref === '' || ref.includes('\0')) return refused('Invalid request.\n\n"ref" wasn\'t supplied.');
      const commit = ref.startsWith('refs/')
        ? await commitOf(dir, ref)
        : ((await commitOf(dir, `refs/heads/${ref}`)) ?? (await commitOf(dir, `refs/tags/${ref}`)));
      if (!commit) return refused(`No ref found for: ${ref}`);
      const text = await workflowText(dir, commit, file);
      if (text === null) return notFound();
      const dispatchInputs = workflowDispatchInputs(text);
      if (dispatchInputs === null) return refused("Workflow does not have 'workflow_dispatch' trigger");
      if (typeof inputs !== 'object' || inputs === null || Array.isArray(inputs)) return refused(`Invalid request.\n\nFor 'properties/inputs', ${JSON.stringify(inputs)} is not an object.`);
      const unexpected = Object.keys(inputs).filter((name) => !Object.hasOwn(dispatchInputs, name));
      if (unexpected.length > 0) return refused(`Unexpected inputs provided: ${JSON.stringify(unexpected)}`);
      const missing = Object.entries(dispatchInputs).find(([name, input]) => input.required && !input.defaulted && !Object.hasOwn(inputs, name));
      if (missing) return refused(`Required input '${missing[0]}' not provided`);
      const disallowed = Object.entries(inputs).find(([name, value]) => !allowedInput(dispatchInputs[name], value));
      if (disallowed) return refused(`Provided value '${disallowed[1]}' for input '${disallowed[0]}' not in the list of allowed values`);
      state.dispatches.push({ repository: full(route), workflow: file, ref, inputs });
      return answer(204);
    }

    // actions/create-github-app-token (.github/workflows/pr-release.yml:117,
    // .github/workflows/publish-github-release.yml:129): the installation of
    // the current repository, then a token for it.
    if ((route = on('GET', '/installation'))) {
      if (!repository(route[1], route[2])) return notFound();
      return answer(200, { id: 1, app_slug: 'release-tagger', account: { login: route[1] } });
    }
    // The token has the App's permissions, or those its `permissions` asks
    // for (create-github-app-token's permission-* inputs), within the App's.
    if (declared(req.method === 'POST' && /^\/app\/installations\/\d+\/access_tokens$/.test(pathname))) {
      const issued = authority.issue(json(body).permissions);
      if (issued.refused) {
        return answer(422, { message: issued.refused, documentation_url: 'https://docs.github.com/rest/apps/apps#create-an-installation-access-token-for-an-app', status: '422' });
      }
      return answer(201, { token: issued.token, expires_at: '2099-01-01T00:00:00Z', permissions: issued.permissions ?? {}, repository_selection: 'selected' });
    }

    // github/codeql-action/init@v4 (4.39.5, .github/workflows/check-code-scanning.yml:142),
    // lib/entry-points.js of its tag in the mirror: the repository's custom
    // properties (:180430, read when the event's repository owner is an
    // organisation), none, and its feature flags (:182007; any status but 403
    // fails the step), none, so every feature takes its default.
    if ((route = on('GET', '/properties/values'))) return repository(route[1], route[2]) ? answer(200, []) : notFound();
    if ((route = on('GET', '/code-scanning/codeql-action/features'))) return repository(route[1], route[2]) ? answer(200, {}) : notFound();

    // github/codeql-action/upload-sarif, .github/workflows/check-security.yml:832:
    // the upload, then its processing status.
    // GitHub requires the commit, the ref and the SARIF itself, of a
    // repository that is there (the REST documentation; the message is
    // GitHub's as remembered).
    if ((route = on('POST', '/code-scanning/sarifs', 'security-events'))) {
      if (!repository(route[1], route[2])) return notFound();
      const { commit_sha, ref, sarif, tool_names } = json(body);
      const missing = [['commit_sha', OBJECT.test(commit_sha)], ['ref', typeof ref === 'string' && ref !== ''], ['sarif', typeof sarif === 'string' && sarif !== '']].find(([, given]) => !given);
      if (missing) return answer(422, { message: `Invalid request.\n\n"${missing[0]}" wasn't supplied.`, documentation_url: 'https://docs.github.com/rest/code-scanning/code-scanning#upload-an-analysis-as-sarif-data', status: '422' });
      const id = `sarif-${state.sarifs.length + 1}`;
      state.sarifs.push({ repository: full(route), id, commit_sha, ref, tool_names });
      return answer(202, { id, url: `https://api.github.com/repos/${full(route)}/code-scanning/sarifs/${id}` });
    }
    // codeql-action's own two routes, in lib/entry-points.js of v4 in the
    // mirror (bf58c2a). Its status report, `PUT
    // /repos/:owner/:repo/code-scanning/analysis/status` (:181193,
    // sendStatusReport), sent at each step's start and end; a failure is only
    // a warning. And analyze's upload, `PUT /repos/:owner/:repo/code-scanning/analysis`
    // (:182144, CodeScanning.target): uploadPayload (:189784) sends
    // buildPayload's object (:189967; `commit_oid`, `ref`, `tool_names` among
    // it) as the body and reads `response.data.id`, whose processing status it
    // then polls through the sarifs route below (:190166). The upload lands in
    // `sarifs` beside upload-sarif's, its commit as `commit_sha`, which is
    // what check-code-scanning's `sarifs[0]` expectation reads.
    if ((route = on('PUT', '/code-scanning/analysis/status', 'security-events'))) return repository(route[1], route[2]) ? answer(200, {}) : notFound();
    if ((route = on('PUT', '/code-scanning/analysis', 'security-events'))) {
      if (!repository(route[1], route[2])) return notFound();
      const { commit_oid, ref, tool_names } = json(body);
      const id = `sarif-${state.sarifs.length + 1}`;
      state.sarifs.push({ repository: full(route), id, commit_sha: commit_oid, ref, tool_names });
      return answer(202, { id, url: `https://api.github.com/repos/${full(route)}/code-scanning/sarifs/${id}` });
    }
    if ((route = on('GET', '/code-scanning/sarifs/([^/]+)'))) {
      const known = state.sarifs.some((sarif) => sarif.repository === full(route) && sarif.id === route[3]);
      return known ? answer(200, { processing_status: 'complete', errors: null }) : notFound();
    }

    // release-please's pull requests, kept in the state's pulls: listed by
    // state, base and head (RPA:47228, RPA:18885), opened (RPA:18894), read
    // (RPA:46943), updated (RPA:46961) and labelled (RPA:18835). The list
    // comes newest first, GitHub's default (sort `created`, direction `desc`);
    // the fake keeps no times, so every sort orders by number, ascending
    // unless asked otherwise, as GitHub's other sorts are.
    const pullsIn = (match) => state.pulls.filter((pull) => pull.repository === full(match));
    if ((route = on('GET', '/pulls'))) {
      if (!repository(route[1], route[2])) return notFound();
      const wanted = parameters.get('state') ?? 'open';
      const sort = parameters.get('sort') ?? 'created';
      const descending = (parameters.get('direction') ?? (sort === 'created' ? 'desc' : 'asc')) === 'desc';
      const pulls = pullsIn(route)
        .toSorted((a, b) => (descending ? b.number - a.number : a.number - b.number))
        .map(pullRest)
        .filter((pull) => wanted === 'all' || pull.state === wanted)
        .filter((pull) => !parameters.has('base') || pull.base.ref === parameters.get('base'))
        .filter((pull) => !parameters.has('head') || pull.head.label === parameters.get('head'));
      return paged(pulls);
    }
    // A pull request opens from a branch onto another, both in the
    // repository, the head with a commit the base lacks: GitHub's 422 when
    // either branch is not there, and when there is nothing between them.
    if ((route = on('POST', '/pulls', 'pull-requests'))) {
      const dir = repository(route[1], route[2]);
      if (!dir) return notFound();
      const { title, head = '', base, body: text = '' } = json(body);
      const branch = head.slice(head.indexOf(':') + 1);
      if (!title || !branch || !base) return answer(422, { message: 'Validation Failed: title, head and base are required' });
      const documentation = 'pulls/pulls#create-a-pull-request';
      const headCommit = await commitOf(dir, `refs/heads/${branch}`);
      if (!headCommit) return answer(422, validationFailed('PullRequest', 'head', 'invalid', documentation));
      const baseCommit = await commitOf(dir, `refs/heads/${base}`);
      if (!baseCommit) return answer(422, validationFailed('PullRequest', 'base', 'invalid', documentation));
      if ((await git(dir, ['merge-base', '--is-ancestor', headCommit, baseCommit])).code === 0) {
        return answer(422, validationCustom('PullRequest', `No commits between ${base} and ${branch}`, documentation));
      }
      if (pullsIn(route).some((pull) => (pull.state ?? 'OPEN') === 'OPEN' && pull.headRefName === branch)) {
        return answer(422, { message: `Validation Failed: A pull request already exists for ${head}` });
      }
      const number = pullsIn(route).reduce((top, pull) => Math.max(top, pull.number), 0) + 1;
      const pull = { repository: full(route), number, title, body: text, state: 'OPEN', labels: [], headRefName: branch, baseRefName: base };
      state.pulls.push(pull);
      return answer(201, pullRest(pull));
    }
    const pullOf = (match) => pullsIn(match).find((pull) => pull.number === Number(match[3]));
    if ((route = on('GET', '/pulls/(\\d+)'))) {
      const pull = pullOf(route);
      return pull ? answer(200, pullRest(pull)) : notFound();
    }
    // An update: a state of `open` or `closed` alone, a merged pull request
    // never reopened (it stays merged when closed again), and a base that is
    // a branch of the repository; GitHub's 422 for each, and nothing changed.
    if ((route = on('PATCH', '/pulls/(\\d+)', 'pull-requests'))) {
      const dir = repository(route[1], route[2]);
      const pull = dir && pullOf(route);
      if (!pull) return notFound();
      const fields = json(body);
      const documentation = 'pulls/pulls#update-a-pull-request';
      if ('state' in fields && !['open', 'closed'].includes(fields.state)) return answer(422, validationFailed('PullRequest', 'state', 'invalid', documentation));
      if (fields.state === 'open' && pull.state === 'MERGED') {
        return answer(422, validationCustom('PullRequest', 'state cannot be changed. The pull request has been merged.', documentation, 'state'));
      }
      if ('base' in fields && !(await commitOf(dir, `refs/heads/${fields.base}`))) return answer(422, validationFailed('PullRequest', 'base', 'invalid', documentation));
      for (const key of ['title', 'body']) if (key in fields) pull[key] = fields[key];
      if ('base' in fields) pull.baseRefName = fields.base;
      if ('state' in fields && pull.state !== 'MERGED') pull.state = fields.state === 'closed' ? 'CLOSED' : 'OPEN';
      return answer(200, pullRest(pull));
    }
    if ((route = on('POST', '/issues/(\\d+)/labels', ['issues', 'pull-requests']))) {
      const pull = pullOf(route);
      if (!pull) return notFound();
      const { labels = [] } = json(body);
      pull.labels = [...new Set([...(pull.labels ?? []), ...labels])];
      return answer(200, pull.labels.map((label) => ({ name: label })));
    }

    // What release-please reads from the repository: its tags (RPA:47994),
    // the files a commit touched (RPA:47608), a branch's head (RPA:18445), a
    // commit's tree (RPA:18603), and trees and blobs, a tree asked for by its
    // branch name too (RPA:4338, RPA:4405).
    if ((route = on('GET', '/tags'))) {
      const dir = repository(route[1], route[2]);
      if (!dir) return notFound();
      const listing = await gitValue(dir, ['for-each-ref', '--format=%(refname:strip=2)%00%(*objectname)%00%(objectname)', 'refs/tags']);
      const tags = listing
        .split('\n')
        .filter(Boolean)
        .map((line) => {
          const [name, peeled, sha] = line.split('\0');
          return { name, commit: { sha: peeled || sha } };
        });
      return paged(tags);
    }
    // A merge commit's files are its diff against its first parent, as GitHub lists them.
    if ((route = on('GET', '/commits/([0-9a-f]{40})'))) {
      const dir = repository(route[1], route[2]);
      if (!dir || !(await isType(dir, route[3], 'commit'))) return notFound();
      const files = await gitValue(dir, ['diff-tree', '--no-commit-id', '--name-only', '-r', '--root', '--diff-merges=first-parent', '-z', route[3]]);
      return answer(200, { sha: route[3], files: files.split('\0').filter(Boolean).map((filename) => ({ filename })) });
    }
    if ((route = on('GET', '/branches/(.+)'))) {
      const dir = repository(route[1], route[2]);
      const branch = decodedSegment(route[3]);
      const sha = dir && (await commitOf(dir, `refs/heads/${branch}`));
      return sha ? answer(200, { name: branch, commit: { sha }, protected: false }) : notFound();
    }
    if ((route = on('GET', '/git/commits/([0-9a-f]{40})'))) {
      const dir = repository(route[1], route[2]);
      if (!dir || !(await isType(dir, route[3], 'commit'))) return notFound();
      const [tree, parents] = (await gitValue(dir, ['show', '-s', '--format=%T%n%P', route[3]])).split('\n');
      return answer(200, { sha: route[3], tree: { sha: tree }, parents: (parents ?? '').split(' ').filter(Boolean).map((sha) => ({ sha })) });
    }
    if ((route = on('GET', '/git/trees/(.+)'))) {
      const dir = repository(route[1], route[2]);
      // tree_sha is a sha, or a branch or tag name, its slashes sent as %2F.
      const named = decodedSegment(route[3]);
      const commit = dir && (OBJECT.test(named) ? named : ((await commitOf(dir, `refs/heads/${named}`)) ?? (await commitOf(dir, `refs/tags/${named}`))));
      const tree = commit && (await git(dir, ['rev-parse', '--verify', '--quiet', `${commit}^{tree}`]));
      if (!tree || tree.code !== 0) return notFound();
      const sha = tree.stdout.toString().trim();
      return answer(200, { sha, tree: await listTree(dir, sha, ['1', 'true'].includes(parameters.get('recursive'))), truncated: false });
    }
    if ((route = on('GET', '/git/blobs/([0-9a-f]{40})'))) {
      const dir = repository(route[1], route[2]);
      if (!dir || !(await isType(dir, route[3], 'blob'))) return notFound();
      const content = (await git(dir, ['cat-file', 'blob', route[3]])).stdout;
      return answer(200, { sha: route[3], size: content.length, encoding: 'base64', content: content.toString('base64') });
    }

    // What release-please writes, a release pull request's commit: a tree
    // over the base commit's (RPA:18610), the commit (RPA:18723) and the
    // branch moved to it, forced (RPA:18636).
    if ((route = on('POST', '/git/trees', 'contents'))) {
      const dir = repository(route[1], route[2]);
      if (!dir) return notFound();
      const { base_tree: base, tree = [] } = json(body);
      const valid =
        (base === undefined || (await isType(dir, base, 'tree'))) &&
        Array.isArray(tree) &&
        tree.every(
          (entry) =>
            typeof entry === 'object' && entry !== null && entry.path &&
            Object.hasOwn(TREE_MODES, entry.mode) &&
            ((typeof entry.content === 'string' && TREE_MODES[entry.mode] === 'blob') || entry.sha === null || OBJECT.test(entry.sha)),
        );
      if (!valid) return answer(422, { message: 'Validation Failed: a tree entry or the base tree is not valid' });
      if (!tree.every((entry) => treePath(entry.path))) return answer(422, { message: 'tree.path contains a malformed path component' });
      // Every sha must name an object of its mode's type (a missing one has
      // none): git writes a tree over any sha, and GitHub refuses it.
      for (const entry of tree) {
        const wanted = TREE_MODES[entry.mode];
        if (typeof entry.sha === 'string' && wanted && (await typeOf(dir, entry.sha)) !== wanted) {
          return answer(422, { message: `Validation Failed: tree.sha ${entry.sha} is not a valid ${wanted}` });
        }
      }
      const files = new Map();
      if (base) for (const entry of await listTree(dir, base, true)) if (entry.type !== 'tree') files.set(entry.path, { mode: entry.mode, sha: entry.sha });
      for (const entry of tree) {
        // An entry replaces what was at its path, and a file there becoming a
        // directory, or a directory a file, takes the other's entries with it.
        for (const held of files.keys()) {
          if (held === entry.path || held.startsWith(`${entry.path}/`) || entry.path.startsWith(`${held}/`)) files.delete(held);
        }
        if (entry.sha === null) continue;
        // A subdirectory is written as git writes it, `40000`, without the zero.
        const mode = entry.mode === '040000' ? '40000' : entry.mode;
        files.set(entry.path, { mode, sha: typeof entry.content === 'string' ? await writeObject(dir, 'blob', entry.content) : entry.sha });
      }
      let sha;
      try {
        sha = await writeTree(dir, files);
      } catch {
        return answer(422, { message: 'Validation Failed: malformed tree' });
      }
      return answer(201, { sha, tree: await listTree(dir, sha, false), truncated: false });
    }
    if ((route = on('POST', '/git/commits', 'contents'))) {
      const dir = repository(route[1], route[2]);
      if (!dir) return notFound();
      const { message, tree, parents = [] } = json(body);
      if (typeof message !== 'string' || !OBJECT.test(tree ?? '') || !Array.isArray(parents) || !parents.every((parent) => OBJECT.test(parent))) {
        return answer(422, { message: 'Validation Failed: message, tree and parents are required' });
      }
      const identity = ['-c', 'user.name=fake-github', '-c', 'user.email=fake-github@example.invalid'];
      const made = await git(dir, [...identity, 'commit-tree', tree, ...parents.flatMap((parent) => ['-p', parent]), '-m', message]);
      if (made.code !== 0) return answer(422, { message: `Validation Failed: ${made.stderr}` });
      const sha = made.stdout.toString().trim();
      return answer(201, { sha, message, tree: { sha: tree }, parents: parents.map((parent) => ({ sha: parent })) });
    }
    if ((route = on('PATCH', '/git/refs/(.+)', 'contents'))) {
      const dir = repository(route[1], route[2]);
      const ref = refName(route[3]);
      const current = dir && (await refSha(dir, ref));
      if (!current) return answer(422, { message: 'Reference does not exist' });
      const { sha = '', force } = json(body);
      if (!OBJECT.test(sha)) return answer(422, { message: 'Invalid request' });
      if (force !== true && (await git(dir, ['merge-base', '--is-ancestor', current, sha])).code !== 0) return answer(422, { message: 'Update is not a fast forward' });
      await checkWorkflows(grant, dir, sha, current);
      if ((await git(dir, ['update-ref', ref, sha])).code !== 0) return answer(422, { message: 'Object does not exist' });
      return answer(200, await refView(dir, ref, sha));
    }
    return false;
  };

  return async (req, res, body = Buffer.alloc(0)) => {
    try {
      try {
        return await handle(req, res, body);
      } catch (error) {
        // A missing scope is found before the route does anything, so the
        // request can be handled again; a workflows refusal is not.
        if (!(error instanceof Forbidden) || !error.missingScope || !(await authority.movedOn(req, error.who))) throw error;
        return await handle(req, res, body);
      }
    } catch (error) {
      if (error instanceof Forbidden) {
        const text = JSON.stringify(NOT_ACCESSIBLE);
        res.writeHead(403, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(text) });
        res.end(text);
        log({ service: 'github', host: hostOf(req), method: req.method, path: req.url, status: 403, outcome: 'forbidden', job: error.who, detail: error.message });
        return true;
      }
      if (error !== UNAUTHENTICATED) throw error;
      const text = JSON.stringify(REQUIRES_AUTHENTICATION);
      res.writeHead(401, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(text) });
      res.end(text);
      log({ service: 'github', host: hostOf(req), method: req.method, path: req.url, status: 401, outcome: 'denied' });
      return true;
    }
  };
}

/** The host a request's Host header names, without its port, in lower case. */
function hostOf(req) {
  return (req.headers.host ?? '').replace(/:\d+$/, '').toLowerCase();
}

/**
 * The operation a GraphQL REQUEST names: its operationName, else the name in
 * its query text. gh sends no operationName, and its query text may open with
 * the fragments the operation spreads: `gh pr list --label` sends
 * `fragment pr on PullRequest{...} query PullRequestSearch(...)`
 * (cli/cli v2.105.0, pkg/cmd/pr/list/http.go:53, searchPullRequests). So the
 * operation is found at the start or after a fragment's closing brace.
 */
export function operationName(request) {
  return request.operationName ?? /(?:^|\})\s*(?:query|mutation)\s+(\w+)/.exec(request.query ?? '')?.[1];
}

/** The longest stretch of an undeclared query's text a log line carries. */
export const QUERY_EXCERPT = 200;

/**
 * What a log line says of a GraphQL request BODY (a Buffer) the fake does not
 * answer: its operation's name and the start of its query, so a 501 names
 * the operation to add without a second run. gh names its operations only in
 * the query text.
 */
export function graphqlDetail(body) {
  const request = json(body);
  const query = String(request.query ?? '').replace(/\s+/g, ' ').trim();
  return `operation ${operationName(request) ?? '(unnamed)'}: ${query.slice(0, QUERY_EXCERPT)}`;
}

/**
 * NODES as one page of a GraphQL connection: FIRST of them (every one when
 * the query names no count) after the cursor AFTER, which is the count of
 * nodes already given (pullRequestsSince's too), and the pageInfo that says
 * whether more follow and where the page ends.
 */
function connectionPage(nodes, first, after) {
  const skip = /^\d+$/.test(String(after)) ? Number(after) : 0;
  const count = Number.isInteger(first) && first > 0 ? first : nodes.length;
  const page = nodes.slice(skip, skip + count);
  return { nodes: page, pageInfo: { hasNextPage: skip + count < nodes.length, endCursor: page.length > 0 ? String(skip + page.length) : null } };
}

/**
 * The search text Q of `gh pr list` (PullRequestSearch) as tests a pull
 * request must pass, one per term: `repo:`, `is:`/`state:` open, closed (a
 * merged pull request is closed too) or merged, `label:` and its negation
 * `-label:`, and free text, matched in the title and body (the title alone
 * under `in:title`, the body alone under `in:body`). `is:pr`, `type:` and
 * `sort:` do not narrow; another qualifier is read as free text.
 */
function searchTerms(q) {
  const words = [...q.matchAll(/(-?)(?:(\w+):)?(?:"([^"]*)"|(\S+))/g)].map(([, negated, qualifier, quoted, bare]) => ({ negated: negated === '-', qualifier, value: quoted ?? bare }));
  const where = words.find((word) => word.qualifier === 'in')?.value;
  const states = { open: ['OPEN'], closed: ['CLOSED', 'MERGED'], merged: ['MERGED'] };
  const terms = [];
  for (const { negated, qualifier, value } of words) {
    let term;
    // GitHub's search takes a repository in any case, as its routes do.
    if (qualifier === 'repo') term = (pull) => pull.repository.toLowerCase() === value.toLowerCase();
    else if ((qualifier === 'is' || qualifier === 'state') && value in states) term = (pull) => states[value].includes(pull.state ?? 'OPEN');
    else if (qualifier === 'label') term = (pull) => (pull.labels ?? []).includes(value);
    else if (['is', 'type', 'sort', 'in'].includes(qualifier)) continue;
    else {
      const text = (qualifier ? `${qualifier}:${value}` : value).toLowerCase();
      term = (pull) => [where !== 'body' && pull.title, where !== 'title' && pull.body].some((field) => typeof field === 'string' && field.toLowerCase().includes(text));
    }
    terms.push(negated ? (pull) => !term(pull) : term);
  }
  return terms;
}

/**
 * GraphQL: the operations gh and release-please send, by name; false for any
 * other. CONTEXT carries the repositories: `{ repository, git, commitOf }`.
 */
async function graphql(state, request, answer, { repository, canonical, git, commitOf }) {
  const repositoryDir = repository;
  const variables = request.variables ?? {};
  /** The `<owner>/<repository>` OWNER and NAME name: canonical when the repository is there, else as asked. */
  const named = (owner, name) => (canonical(owner, name) ?? [owner, name]).join('/');
  const data = (value) => answer(200, { data: value });
  /** GitHub's answer for a repository that is not there: no data, and NOT_FOUND. */
  const repositoryNotFound = (repository) =>
    answer(200, { data: { repository: null }, errors: [{ type: 'NOT_FOUND', message: `Could not resolve to a Repository with the name '${repository}'.` }] });
  switch (operationName(request)) {
    case 'PullRequestByNumber': {
      const repository = named(variables.owner, variables.repo);
      const pull = state.pulls.find((item) => item.repository === repository && item.number === variables.pr_number);
      if (!pull) return answer(200, { data: { repository: { pullRequest: null } }, errors: [{ type: 'NOT_FOUND', message: `Could not resolve to a PullRequest with the number of ${variables.pr_number}.` }] });
      return data({ repository: { pullRequest: pullView(pull) } });
    }
    case 'PullRequestUpdate': {
      const { pullRequestId, ...fields } = variables.input ?? {};
      const pull = state.pulls.find((item) => pullView(item).id === pullRequestId);
      if (!pull) return answer(200, { data: { updatePullRequest: null }, errors: [{ type: 'NOT_FOUND', message: `Could not resolve to a node with the global id of '${pullRequestId}'` }] });
      for (const key of ['title', 'body', 'baseRefName']) if (key in fields) pull[key] = fields[key];
      return data({ updatePullRequest: { __typename: 'UpdatePullRequestPayload' } });
    }
    case 'PullRequestSearch': {
      const terms = searchTerms(String(variables.q ?? ''));
      const nodes = state.pulls.filter((pull) => terms.every((term) => term(pull))).map(pullView);
      const order = /(?:^|\s)sort:(?:created|updated)-(asc|desc)(?:\s|$)/.exec(String(variables.q ?? ''))?.[1];
      const sorted = order ? nodes.toSorted((a, b) => (order === 'asc' ? a.number - b.number : b.number - a.number)) : nodes;
      return data({ search: { issueCount: sorted.length, ...connectionPage(sorted, variables.limit ?? variables.first, variables.endCursor ?? variables.after) } });
    }
    // gh pr edit's lookup of the pull request's project items, run beside
    // the PullRequestByNumber find (cli/cli v2.105.0,
    // api/queries_projects_v2.go:176, called at pkg/cmd/pr/shared/finder.go:289;
    // scripts/release/pr-store-notes.sh:144). None: the fake keeps no projects.
    case 'PullRequestProjectItems': {
      const repository = named(variables.owner, variables.name);
      const pull = state.pulls.find((item) => item.repository === repository && item.number === variables.number);
      if (!pull) return answer(200, { data: { repository: { pullRequest: null } }, errors: [{ type: 'NOT_FOUND', message: `Could not resolve to a PullRequest with the number of ${variables.number}.` }] });
      return data({ repository: { pullRequest: { projectItems: { totalCount: 0, nodes: [], pageInfo: { hasNextPage: false, endCursor: null } } } } });
    }
    // gh pr list --label asks which search types the schema has before it
    // searches (cli/cli v2.105.0, internal/featuredetection/feature_detection.go:468,
    // called at pkg/cmd/pr/list/http.go:37; scripts/release/resolve-version.sh:137).
    // github.com's: ISSUE_ADVANCED is there, so gh opts in to the advanced
    // syntax PullRequestSearch reads.
    case 'SearchType_enumValues':
      return data({ SearchType: { enumValues: ['ISSUE', 'ISSUE_ADVANCED', 'ISSUE_SEMANTIC', 'ISSUE_HYBRID', 'REPOSITORY', 'USER', 'DISCUSSION'].map((name) => ({ name })) } });
    // gh release view, upload, edit, download and delete look a draft up by
    // its tag beside the REST lookup (cli/cli v2.105.0,
    // pkg/cmd/release/shared/fetch.go:255; scripts/release/release-assets.sh:114,
    // :172, :359): the release with that tag, its database id and whether it
    // is a draft, null when there is none.
    case 'RepositoryReleaseByTag': {
      const repository = named(variables.owner, variables.name);
      if (!repositoryDir(variables.owner, variables.name)) return repositoryNotFound(repository);
      // Of releases sharing the tag (drafts may), the published one, which holds it.
      const tagged = state.releases.filter((item) => item.repository === repository && item.tag_name === variables.tagName);
      const release = tagged.find((item) => !item.draft) ?? tagged[0];
      return data({ repository: { release: release ? { databaseId: release.id, isDraft: Boolean(release.draft) } : null } });
    }
    // gh release list (scripts/ota/baseline.sh:27): newest first, or oldest
    // with `direction: ASC` (gh release list --order asc), the latest marked
    // as GitHub marks it (latestRelease), a draft not published.
    case 'RepositoryReleaseList': {
      const repository = named(variables.owner, variables.name);
      if (!repositoryDir(variables.owner, variables.name)) return repositoryNotFound(repository);
      const latest = latestRelease(state.releases, repository);
      const mine = state.releases.filter((release) => release.repository === repository);
      const nodes = (variables.direction === 'ASC' ? mine : mine.toReversed()).map((release) => {
        const view = releaseView(release);
        return {
          name: view.name,
          tagName: view.tag_name,
          isDraft: view.draft,
          isPrerelease: view.prerelease,
          isLatest: release === latest,
          createdAt: view.created_at,
          publishedAt: view.published_at,
        };
      });
      return data({ repository: { releases: connectionPage(nodes, variables.perPage ?? variables.first, variables.endCursor ?? variables.after) } });
    }
    // release-please's latest releases, RPA:47375: each with its tag's commit,
    // newest first; a draft's tag is not there until it is published.
    case 'releases': {
      const repository = named(variables.owner, variables.repo);
      const dir = repositoryDir(variables.owner, variables.repo);
      if (!dir) return repositoryNotFound(repository);
      const nodes = [];
      for (const release of state.releases.filter((item) => item.repository === repository).toReversed()) {
        const oid = await commitOf(dir, `refs/tags/${release.tag_name}`);
        const view = releaseView(release);
        nodes.push({ name: view.name, tag: { name: view.tag_name }, tagCommit: oid ? { oid } : null, url: view.html_url, description: view.body, isDraft: view.draft });
      }
      return data({ repository: { releases: connectionPage(nodes, variables.num, variables.cursor) } });
    }
    // release-please's commits since a release, RPA:47863: a branch's
    // history from git, a page at a time, the cursor the count already given.
    // No commit is associated with a pull request.
    case 'pullRequestsSince': {
      const dir = repository(variables.owner, variables.repo);
      if (!dir) return data({ repository: null });
      const qualified = String(variables.targetBranch ?? '');
      const head = await commitOf(dir, qualified.startsWith('refs/') ? qualified : `refs/heads/${qualified}`);
      if (!head) return data({ repository: { ref: null } });
      const skip = /^\d+$/.test(String(variables.cursor)) ? Number(variables.cursor) : 0;
      const num = variables.num;
      // `$num: Int!` gives the page's size: GitHub refuses a value that is not
      // a whole number, and one past a connection's limit of 100.
      if (!Number.isInteger(num) || num < 1 || num > 100) {
        return answer(200, { errors: [{ message: `Variable $num of type Int! was provided invalid value ${JSON.stringify(num ?? null)}: a whole number from 1 to 100` }] });
      }
      const log = await git(dir, ['log', '--format=%H%x1f%an%x1f%ae%x1f%B%x1e', `--skip=${skip}`, `--max-count=${num + 1}`, head]);
      if (log.code !== 0) throw new Error(`git log exited ${log.code}: ${log.stderr}`);
      const commits = log.stdout
        .toString()
        .split('\x1e')
        .map((record) => record.replace(/^\n/, ''))
        .filter(Boolean)
        .map((record) => {
          const [sha, name, email, message] = record.split('\x1f');
          return { associatedPullRequests: { nodes: [] }, sha, message, author: { name, email, user: null } };
        });
      const nodes = commits.slice(0, num);
      const pageInfo = { hasNextPage: commits.length > num, endCursor: String(skip + nodes.length) };
      return data({ repository: { ref: { target: { history: { nodes, pageInfo } } } } });
    }
    default:
      return false;
  }
}
