// scripts/integration/fake-github-api.mjs: the REST and GraphQL API of the
// fake GitHub, answered from in-memory state.
//
// Every route is driven in-process through the handler, against real bare
// repositories and the real git, with the state asserted after each call: git
// refs, kept in the repository (a missing ref is a 404, which reserve-tag.sh
// relies on; creating an existing ref, or a tag git already holds, is a 422),
// a published release's tag made when the repository lacks it and a draft's
// not until an edit publishes it, an edit that moves a release's tag, a
// draft not served by tag but by id, target_commitish as a branch or a full
// sha alone, two creates of one tag at once, ids never given twice, an upload
// through another repository (404), asset names renamed as GitHub does and a
// missing Content-Type (422), an asset's JSON unless its bytes are asked for,
// the editable fields of a
// release and the fields an update may not set, an asset with a duplicate
// name or none and a release on a tag one already has (GitHub's 422 body), a
// malformed escape on any path (GitHub's 400) and a tag whose escapes are not
// UTF-8 (404), a tree entry path that climbs out (422), repositoryView,
// releases and
// their assets (upload on uploads.github.com, download, the --clobber delete),
// workflow runs (act's own run, the current one), reruns (only of a finished
// run with a failed job) and cancels (a finished run is a 409), workflow
// lookups by a file name the default branch holds or by id, dispatches (a
// `ref` the repository holds, whose workflow file is there and declares
// workflow_dispatch), every list a page at a time with its Link header, and
// GraphQL connections a page at a time, the release list (fastlane's
// update check reads fastlane/fastlane's, a fixed answer), gh's
// GraphQL operations for pull requests, their project items, the search
// types, a release by its tag and the release list (its order, the latest
// release, a repository that is not there, its pages; an unknown
// operation is undeclared; a pull request search by state, labels, negated
// labels and free text), the App installation token, SARIF uploads
// (upload-sarif's and codeql-action analyze's) and its status reports, the two
// routes actions/checkout asks, release-please's calls (its pull requests,
// opened only between two branches with a commit between them, a merged one
// never reopened,
// tags, commit files, branches, trees, blobs, the tree, commit and forced ref
// update of a release pull request, and its two GraphQL queries), and every
// route a 404 reaches. Then authentication (hasCredentials, and a write
// without credentials a 401 logged as denied that changes nothing, a read and
// an undeclared write unaffected), the token permissions (tokenOf, allows,
// graphqlScope, createAuthority's judging and App tokens narrowed or refused,
// a write the job may not make a 403 logged as forbidden with its job that
// changes nothing, a label by either scope, a GraphQL query needing none),
// GitHub's workflows rule (workflowChange, and a ref or a release's tag made
// or moved to a commit whose workflows differ from the default branch's tip,
// a ref moved to a commit that removes one and a new ref at a commit no ref
// holds that removes one refused 403 without workflows: write, a new ref at
// a commit another ref holds not), a dispatch's choice and boolean values,
// refs refused for a body of the wrong type,
// fewer than two slashes, a NUL byte or the default branch, a force that is
// not `true`, an annotated tag's type, branches and trees by an encoded or tag
// name, a merge commit's first-parent files, a path with a tab, and a tree
// whose shas must name their mode's type, with 040000 subdirectories and a
// file and a directory replacing each other. The handler
// mounted in the HTTPS server, and --seed, are covered in
// test/fake-github.test.mjs.
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import {
  ACT_RUN_ID,
  ACT_WORKFLOW,
  allows,
  createApi,
  createAuthority,
  Forbidden,
  GITHUB_TOKEN,
  graphqlScope,
  INSTALLATION_TOKEN,
  NOT_ACCESSIBLE,
  tokenOf,
  declaresWorkflowDispatch,
  FASTLANE_VERSION,
  graphqlDetail,
  hasCredentials,
  initialState,
  operationName,
  QUERY_EXCERPT,
  refName,
  REQUIRES_AUTHENTICATION,
  repositoryDirectory,
  repositoryName,
  repositoryView,
  treeBytes,
  untaggedName,
  workflowChange,
  workflowDispatchInputs,
  workflowId,
  workflowRefusal,
} from '../scripts/integration/fake-github-api.mjs';

const SHA = 'a'.repeat(40);
/** The credentials every call carries unless it names its own headers: act's GITHUB_TOKEN, as gh sends it. */
const TOKEN = 'token integration-fake-token';
const scratch = mkdtempSync(path.join(tmpdir(), 'fake-github-api-'));
after(() => rmSync(scratch, { recursive: true, force: true }));

/** Git with a fixed identity in DIR; its output, trimmed. */
function git(dir, ...args) {
  return execFileSync('git', ['-C', dir, '-c', 'user.name=test', '-c', 'user.email=test@example.invalid', ...args], { encoding: 'utf8' }).trim();
}

/** FILES (a path to its text, or null to remove it) written into the checkout WORK. */
function writeFiles(work, files) {
  for (const [file, text] of Object.entries(files)) {
    const target = path.join(work, file);
    if (text === null) {
      rmSync(target);
      continue;
    }
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, text);
  }
}

/**
 * Bare repositories o/r and o/other, each with one commit on main holding
 * a.txt and FILES, and the options createApi takes to reach them with the
 * real git: `{ options, dir, commit }`, DIR the directory of o/r.
 */
let made = 0;
function repositories(files = {}) {
  made += 1;
  const root = path.join(scratch, `repos-${made}`);
  const work = path.join(root, 'work');
  execFileSync('git', ['init', '-q', '--initial-branch=main', work]);
  writeFiles(work, { 'a.txt': 'a\n', ...files });
  git(work, 'add', '-A');
  git(work, 'commit', '-q', '-m', 'first');
  for (const name of ['r', 'other']) execFileSync('git', ['clone', '-q', '--bare', work, path.join(root, 'o', `${name}.git`)]);
  const repository = (owner, name) => repositoryDirectory(root, owner, name);
  const run = (dir, args) =>
    new Promise((resolve) => {
      execFile('git', args, { cwd: dir, encoding: 'buffer' }, (error, stdout, stderr) => resolve({ code: error ? error.code : 0, stdout, stderr: stderr.toString() }));
    });
  return { options: { repository, git: run }, dir: path.join(root, 'o/r.git'), commit: git(work, 'rev-parse', 'HEAD') };
}

/** A branch NAME of the bare repository DIR: a commit over main that writes FILES; its sha. */
function branch(dir, name, files = {}) {
  made += 1;
  const work = path.join(scratch, `branch-${made}`);
  execFileSync('git', ['clone', '-q', dir, work]);
  writeFiles(work, files);
  git(work, 'add', '-A');
  git(work, 'commit', '-q', '--allow-empty', '-m', name);
  execFileSync('git', ['-C', work, 'push', '-q', 'origin', `HEAD:refs/heads/${name}`]);
  return git(work, 'rev-parse', 'HEAD');
}

/** The content type RES was answered with. */
function written(res) {
  return res.headers['content-type'];
}

/**
 * A handler over STATE, logging into ENTRIES, and a caller that resolves to
 * `{ status, body, headers }`; a call sends TOKEN unless it gives its headers.
 */
function api(seed = {}, options) {
  const state = initialState(seed);
  const entries = [];
  const handle = createApi(state, (entry) => entries.push(entry), options);
  const call = async (method, url, { host = 'api.github.com', body, headers } = {}) => {
    const res = {
      writeHead(status, written) { this.status = status; this.headers = written; },
      end(data) { this.data = data; },
    };
    const raw = body === undefined ? undefined : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
    const handled = await handle({ method, url, headers: headers ?? { host: `${host}:443`, authorization: TOKEN } }, res, raw);
    if (!handled) return { handled };
    const text = Buffer.isBuffer(res.data) ? res.data.toString() : res.data;
    return { handled, status: res.status, headers: res.headers, text, body: text && written(res).includes('json') ? JSON.parse(text) : undefined };
  };
  return { state, entries, call };
}

test('initialState gives every collection, seeded over; workflowId is stable and positive', () => {
  assert.deepEqual(initialState(), { releases: [], runs: [], dispatches: [], pulls: [], pushes: [], sarifs: [], databases: [] });
  assert.deepEqual(initialState({ pulls: [{ number: 1 }] }).pulls, [{ number: 1 }]);
  assert.equal(workflowId('ci.yml'), workflowId('ci.yml'));
  assert.notEqual(workflowId('ci.yml'), workflowId('cd.yml'));
  assert.ok(workflowId('ci.yml') > 0);
});

test('git refs live in the repository: a missing ref is a 404, a created one reads back and is in git, an existing one is a 422, a deleted one is gone', async () => {
  const { options, dir, commit } = repositories();
  const { entries, call } = api({}, options);
  const missing = await call('GET', '/repos/o/r/git/ref/tags/v1');
  assert.equal(missing.status, 404);
  assert.deepEqual(missing.body, { message: 'Not Found' });
  assert.equal(entries.at(-1).outcome, 'not-found');
  assert.deepEqual((await call('GET', '/repos/o/r/git/ref/heads/main')).body, { ref: 'refs/heads/main', object: { sha: commit, type: 'commit' } });
  assert.equal((await call('POST', '/repos/o/r/git/refs', { body: { ref: 'refs/tags/v1', sha: commit } })).status, 201);
  assert.equal(git(dir, 'rev-parse', 'refs/tags/v1'), commit, 'the ref is in the repository');
  assert.deepEqual((await call('GET', '/repos/o/r/git/ref/tags/v1')).body.object.sha, commit);
  const again = await call('POST', '/repos/o/r/git/refs', { body: { ref: 'refs/tags/v1', sha: commit } });
  assert.equal(again.status, 422);
  assert.match(again.body.message, /already exists/);
  git(dir, 'tag', 'pushed', commit);
  assert.equal((await call('POST', '/repos/o/r/git/refs', { body: { ref: 'refs/tags/pushed', sha: commit } })).status, 422, 'a tag git already holds');
  assert.match((await call('POST', '/repos/o/r/git/refs', { body: { ref: 'refs/tags/v2', sha: SHA } })).body.message, /Object does not exist/);
  for (const body of [{}, { ref: 'refs/tags/v2' }, { ref: 'tags/v2', sha: commit }, { ref: 'refs/tags/a..b', sha: commit }, 'not json', undefined]) {
    assert.equal((await call('POST', '/repos/o/r/git/refs', { body })).status, 422, JSON.stringify(body));
  }
  assert.equal((await call('GET', '/repos/o/r/git/ref/tags/a..b')).status, 404, 'not a ref name');
  assert.equal((await call('POST', '/repos/o/missing/git/refs', { body: { ref: 'refs/tags/v1', sha: commit } })).status, 404);
  assert.equal((await call('GET', '/repos/o/missing/git/ref/tags/v1')).status, 404);
  const deleted = await call('DELETE', '/repos/o/r/git/refs/tags/v1');
  assert.equal(deleted.status, 204);
  assert.equal(deleted.text, '');
  assert.throws(() => git(dir, 'rev-parse', '--verify', '--quiet', 'refs/tags/v1'));
  assert.equal((await call('DELETE', '/repos/o/r/git/refs/tags/v1')).status, 422);
  assert.equal((await call('DELETE', '/repos/o/missing/git/refs/tags/v1')).status, 422);
  assert.deepEqual(entries[0], { service: 'github', host: 'api.github.com', method: 'GET', path: '/repos/o/r/git/ref/tags/v1', status: 404, outcome: 'not-found' });
});

test('releases: create, view by tag, edit, upload, download, the clobber delete, delete, and each one that is not there', async () => {
  const { options, dir, commit } = repositories();
  const { state, call } = api({ releases: [{ id: 7, repository: 'o/other', tag_name: 'v1' }] }, options);
  assert.equal((await call('POST', '/repos/o/r/releases', { body: {} })).status, 422);
  assert.equal((await call('POST', '/repos/o/missing/releases', { body: { tag_name: 'v1' } })).status, 404);
  assert.equal((await call('POST', '/repos/o/r/releases', { body: { tag_name: 'v2', target_commitish: 'nowhere' } })).status, 422);
  assert.equal((await call('POST', '/repos/o/r/releases', { body: { tag_name: 'a..b' } })).status, 422);
  const created = await call('POST', '/repos/o/r/releases', { body: { tag_name: 'v1', name: 'One', prerelease: true } });
  assert.equal(created.status, 201);
  assert.equal(created.body.id, 8);
  assert.equal(git(dir, 'rev-parse', 'refs/tags/v1'), commit, 'the release made its tag at the default branch');
  git(dir, 'tag', 'existing', commit);
  const onExisting = await call('POST', '/repos/o/r/releases', { body: { tag_name: 'existing', target_commitish: 'main', id: 99, repository: 'x/y' } });
  assert.deepEqual([onExisting.status, onExisting.body.id], [201, 9], 'a release on a tag git holds; id and repository are not taken');
  assert.equal((await call('DELETE', '/repos/o/r/releases/9')).status, 204);
  const INVALID_REQUEST = { message: 'You have sent an invalid request. Please do not send this request again.', documentation_url: 'https://developer.github.com/v3/' };
  for (const [method, target, host] of [['GET', '/repos/o/r/releases/tags/%E0%A4%A'], ['GET', '/repos/o/r/git/ref/tags/%ZZ'], ['DELETE', '/repos/o/r/git/refs/tags/%'], ['POST', '/repos/o/r/releases/8/assets%2', 'uploads.github.com']]) {
    const refused = await call(method, target, { host });
    assert.deepEqual([refused.status, refused.body], [400, INVALID_REQUEST], `a malformed escape: ${method} ${target}`);
  }
  assert.equal((await call('GET', '/repos/o/r/releases/tags/%E0%A4')).status, 404, 'escapes that are not UTF-8 name no tag');
  assert.equal((await call('GET', '/repos/o/r/git/ref/tags/%E0%A4')).status, 404, 'nor a ref');
  assert.equal(created.body.html_url, 'https://github.com/o/r/releases/tag/v1');
  assert.equal(created.body.upload_url, 'https://uploads.github.com/repos/o/r/releases/8/assets{?name,label}');
  const duplicateRelease = await call('POST', '/repos/o/r/releases', { body: { tag_name: 'v1' } });
  assert.deepEqual([duplicateRelease.status, duplicateRelease.body], [422, {
    message: 'Validation Failed',
    errors: [{ resource: 'Release', code: 'already_exists', field: 'tag_name' }],
    documentation_url: 'https://docs.github.com/rest/releases/releases#create-a-release',
    status: '422',
  }]);
  const viewed = await call('GET', '/repos/o/r/releases/tags/v1');
  assert.deepEqual([viewed.body.name, viewed.body.body, viewed.body.draft, viewed.body.prerelease], ['One', '', false, true]);
  const other = await call('GET', '/repos/o/other/releases/tags/v1');
  assert.deepEqual([other.body.id, other.body.name, other.body.assets], [7, '', []]);
  assert.equal((await call('GET', '/repos/o/r/releases/tags/v9')).status, 404);

  const edited = await call('PATCH', '/repos/o/r/releases/8', { body: { prerelease: false, body: 'notes', id: 1, repository: 'x/y', assets: [{ id: 3 }] } });
  assert.deepEqual([edited.status, edited.body.prerelease, edited.body.body, edited.body.id, edited.body.assets], [200, false, 'notes', 8, []]);
  assert.equal(state.releases[1].repository, 'o/r', 'an edit never moves a release');
  const kept = await call('PATCH', '/repos/o/r/releases/8', { body: { generate_release_notes: true, upload_url: 'https://elsewhere', node_id: 'X', make_latest: 'false' } });
  assert.deepEqual([kept.body.upload_url, kept.body.node_id], ['https://uploads.github.com/repos/o/r/releases/8/assets{?name,label}', 'RE_8']);
  assert.deepEqual(
    Object.keys(state.releases[1]).sort(),
    ['assets', 'body', 'id', 'make_latest', 'name', 'prerelease', 'repository', 'tag_name'],
    'only the fields an update may set: generate_release_notes is read by a create alone',
  );
  for (const body of ['null', '[]', '7', '"text"']) {
    const unchanged = await call('PATCH', '/repos/o/r/releases/8', { body });
    assert.deepEqual([unchanged.status, unchanged.body.id, unchanged.body.body], [200, 8, 'notes'], `a body of ${body} changes nothing`);
  }
  assert.equal((await call('PATCH', '/repos/o/r/releases/99', { body: {} })).status, 404);

  const OCTET = 'application/octet-stream';
  const upload = (id, name, data, { repository = 'o/r', type = OCTET } = {}) =>
    call('POST', `/repos/${repository}/releases/${id}/assets?name=${name}`, { body: data, headers: { host: 'uploads.github.com', authorization: TOKEN, ...(type && { 'content-type': type }) } });
  const asset = await upload(8, 'app.apk', 'apk bytes');
  assert.equal(asset.status, 201);
  assert.deepEqual([asset.body.id, asset.body.name, asset.body.size], [1, 'app.apk', 9]);
  assert.equal(asset.body.url, 'https://api.github.com/repos/o/r/releases/assets/1');
  assert.equal(asset.body.browser_download_url, 'https://github.com/o/r/releases/download/v1/app.apk');
  assert.equal((await upload(99, 'x', 'x')).status, 404);
  const assetInvalid = (code) => ({
    message: 'Validation Failed',
    errors: [{ resource: 'ReleaseAsset', code, field: 'name' }],
    documentation_url: 'https://docs.github.com/rest/releases/assets#upload-a-release-asset',
    status: '422',
  });
  const duplicate = await upload(8, 'app.apk', 'again');
  assert.deepEqual([duplicate.status, duplicate.body], [422, assetInvalid('already_exists')], 'a duplicate name is a 422');
  const unnamed = await call('POST', '/repos/o/r/releases/8/assets', { host: 'uploads.github.com', body: 'x' });
  assert.deepEqual([unnamed.status, unnamed.body], [422, assetInvalid('missing_field')]);
  const emptyName = await upload(8, '', 'x');
  assert.deepEqual([emptyName.status, emptyName.body], [422, assetInvalid('missing_field')]);
  assert.deepEqual(state.releases[1].assets.map((item) => [item.name, Buffer.from(item.data, 'base64').toString()]), [['app.apk', 'apk bytes']], 'a refused upload stores nothing');
  assert.equal((await upload(7, 'b.txt', 'b')).status, 404, "o/other's release 7, through o/r");
  const otherAsset = await upload(7, 'b.txt', 'b', { repository: 'o/other' });
  assert.equal(otherAsset.body.id, 2, 'asset ids are unique across releases');
  assert.equal((await call('PUT', '/repos/o/r/releases/8/assets?name=a', { host: 'uploads.github.com' })).handled, false);

  const bytes = (target) => call('GET', target, { headers: { host: 'api.github.com', accept: OCTET } });
  const download = await bytes('/repos/o/r/releases/assets/1');
  assert.deepEqual([download.status, download.headers['content-type'], download.text], [200, OCTET, 'apk bytes']);
  const metadata = await call('GET', '/repos/o/r/releases/assets/1', { headers: { host: 'api.github.com', accept: 'application/vnd.github+json' } });
  assert.deepEqual([metadata.status, metadata.body.id, metadata.body.name, metadata.body.browser_download_url], [200, 1, 'app.apk', 'https://github.com/o/r/releases/download/v1/app.apk'], 'JSON unless the bytes are asked for');
  assert.equal((await call('GET', '/repos/o/r/releases/assets/1')).body.id, 1, 'JSON with no Accept header too');
  assert.equal((await bytes('/repos/o/r/releases/assets/2')).status, 404, 'an asset of another repository');
  state.releases[0].assets.push({ id: 5, name: 'empty' });
  const empty = await bytes('/repos/o/other/releases/assets/5');
  assert.deepEqual([empty.text, empty.headers['content-type']], ['', OCTET]);
  assert.equal((await call('DELETE', '/repos/o/r/releases/assets/1')).status, 204);
  assert.deepEqual(state.releases[1].assets, []);
  assert.equal((await call('DELETE', '/repos/o/r/releases/assets/1')).status, 404);

  assert.equal((await call('DELETE', '/repos/o/r/releases/8')).status, 204);
  assert.deepEqual(state.releases.map((release) => release.id), [7]);
  assert.equal((await call('DELETE', '/repos/o/r/releases/8')).status, 404);
  assert.equal((await call('POST', '/repos/o/r/releases', { body: { tag_name: 'v3' } })).body.id, 10, 'an id is never given twice: not 8 or 9, both deleted');
  state.releases.push({ id: 20, repository: 'o/r', tag_name: 'v0' });
  assert.equal((await call('GET', '/repos/o/r/releases/assets/1')).status, 404, 'a release with no assets');
});

test('releases: ids are never given twice, an upload goes to the repository its path names, its name is renamed as GitHub does and its Content-Type is required', async () => {
  const { options } = repositories();
  const { state, call } = api({ releases: [{ id: 3, repository: 'o/other', tag_name: 'v1', assets: [{ id: 30, name: 'seeded' }] }] }, options);
  const upload = (repository, id, name, headers = { 'content-type': 'text/plain' }) =>
    call('POST', `/repos/${repository}/releases/${id}/assets?name=${encodeURIComponent(name)}`, { body: 'x', headers: { host: 'uploads.github.com', authorization: TOKEN, ...headers } });
  const first = await call('POST', '/repos/o/r/releases', { body: { tag_name: 'v1' } });
  assert.equal(first.body.id, 4, 'above every seeded id');
  const asset = await upload('o/r', 4, 'a.txt');
  assert.deepEqual([asset.status, asset.body.id, asset.body.content_type], [201, 31, 'text/plain']);
  assert.equal((await call('DELETE', '/repos/o/r/releases/assets/31')).status, 204);
  assert.equal((await upload('o/r', 4, 'a.txt')).body.id, 32, 'not 31 again, after its delete');
  assert.equal((await call('DELETE', '/repos/o/r/releases/4')).status, 204);
  const second = await call('POST', '/repos/o/r/releases', { body: { tag_name: 'v2' } });
  assert.equal(second.body.id, 5, 'not 4 again, after its delete');
  assert.equal((await upload('o/r', 5, 'b.txt')).body.id, 33, 'nor 32, deleted with its release');

  assert.equal((await upload('o/r', 3, 'c.txt')).status, 404, "o/other's release, through o/r");
  assert.equal((await upload('o/missing', 3, 'c.txt')).status, 404);
  assert.deepEqual(state.releases[0].assets.map((item) => item.name), ['seeded'], 'nothing attached by an upload through another repository');

  for (const [given, kept] of [['My App (1).zip', 'My.App.1.zip'], ['.hidden.', 'hidden'], ['a~b+c_d-e.f', 'a.b+c_d-e.f']]) {
    const renamed = await upload('o/r', 5, given);
    assert.deepEqual([renamed.status, renamed.body.name, renamed.body.browser_download_url], [201, kept, `https://github.com/o/r/releases/download/v2/${kept}`], given);
  }
  assert.equal((await upload('o/r', 5, 'My App 1.zip')).status, 422, 'a name that is renamed to one the release has');
  const nameless = await upload('o/r', 5, '()');
  assert.deepEqual([nameless.status, nameless.body.errors], [422, [{ resource: 'ReleaseAsset', code: 'missing_field', field: 'name' }]], 'nothing left of the name');
  const untyped = await upload('o/r', 5, 'd.txt', {});
  assert.deepEqual([untyped.status, untyped.body.errors], [422, [{ resource: 'ReleaseAsset', code: 'missing_field', field: 'content_type' }]]);
  assert.ok(!state.releases.at(-1).assets.some((item) => item.name === 'd.txt'), 'an upload with no Content-Type stores nothing');
});

test('releases: a draft makes no tag and is not served by tag until it is published; an edit that publishes it or moves its tag makes the tag, and a taken tag is refused', async () => {
  const { options, dir, commit } = repositories();
  const tagOf = (name) => {
    try {
      return git(dir, 'rev-parse', '--verify', '--quiet', `refs/tags/${name}`);
    } catch {
      return null;
    }
  };
  const { state, call } = api({}, options);
  const graphql = async (query, variables) => (await call('POST', '/graphql', { body: { query, variables } })).body;
  const draft = await call('POST', '/repos/o/r/releases', { body: { tag_name: 'v1', draft: true, target_commitish: 'main' } });
  assert.deepEqual([draft.status, draft.body.draft, tagOf('v1')], [201, true, null], 'a draft has no tag');
  assert.equal((await call('GET', '/repos/o/r/git/ref/tags/v1')).status, 404);
  assert.equal((await call('GET', '/repos/o/r/releases/tags/v1')).status, 404, 'a draft is not served by its tag');
  assert.equal((await call('GET', `/repos/o/r/releases/${draft.body.id}`)).body.tag_name, 'v1', 'it is by its id, where gh finds it');
  assert.equal((await call('GET', '/repos/o/r/releases/99')).status, 404);
  assert.equal((await call('GET', `/repos/o/other/releases/${draft.body.id}`)).status, 404, 'its id through another repository');
  const before = (await graphql('query releases { x }', { owner: 'o', repo: 'r' })).data.repository.releases.nodes;
  assert.deepEqual(before.map((node) => [node.tag.name, node.tagCommit, node.isDraft]), [['v1', null, true]], "release-please sees a draft's tag as not there");

  const renamed = await call('PATCH', `/repos/o/r/releases/${draft.body.id}`, { body: { tag_name: 'v1.0' } });
  assert.deepEqual([renamed.status, renamed.body.tag_name, tagOf('v1.0')], [200, 'v1.0', null], 'a draft moved to another tag still makes none');
  const published = await call('PATCH', `/repos/o/r/releases/${draft.body.id}`, { body: { draft: false } });
  assert.deepEqual([published.status, published.body.draft, tagOf('v1.0')], [200, false, commit], 'publishing makes the tag at target_commitish');
  assert.equal((await call('GET', '/repos/o/r/releases/tags/v1.0')).body.id, draft.body.id);
  const after = (await graphql('query releases { x }', { owner: 'o', repo: 'r' })).data.repository.releases.nodes;
  assert.deepEqual(after.map((node) => node.tagCommit), [{ oid: commit }]);

  const moved = await call('PATCH', `/repos/o/r/releases/${draft.body.id}`, { body: { tag_name: 'v9' } });
  assert.deepEqual([moved.status, tagOf('v9'), tagOf('v1.0')], [200, commit, commit], 'a published release moved to another tag makes it; the old tag stays, as on GitHub');
  const other = await call('POST', '/repos/o/r/releases', { body: { tag_name: 'v2' } });
  const taken = await call('PATCH', `/repos/o/r/releases/${other.body.id}`, { body: { tag_name: 'v9' } });
  assert.deepEqual([taken.status, taken.body.errors], [422, [{ resource: 'Release', code: 'already_exists', field: 'tag_name' }]]);
  assert.match(taken.body.documentation_url, /update-a-release$/);
  for (const tagName of ['', 'a..b', 7]) {
    const invalid = await call('PATCH', `/repos/o/r/releases/${other.body.id}`, { body: { tag_name: tagName } });
    assert.deepEqual([invalid.status, invalid.body.errors?.[0].code], [422, 'invalid'], `tag_name ${JSON.stringify(tagName)}`);
  }
  assert.equal(state.releases.find((item) => item.id === other.body.id).tag_name, 'v2', 'a refused edit changes nothing');
  assert.equal((await call('PATCH', '/repos/o/missing/releases/1', { body: {} })).status, 404);

  const nowhere = await call('POST', '/repos/o/r/releases', { body: { tag_name: 'v3', draft: true, target_commitish: 'nowhere' } });
  assert.equal(nowhere.status, 201, "a draft's target is not resolved until it is published");
  const refused = await call('PATCH', `/repos/o/r/releases/${nowhere.body.id}`, { body: { draft: false, name: 'Three' } });
  assert.deepEqual([refused.status, refused.body.message, tagOf('v3')], [422, 'Validation Failed: target_commitish names no commit to make tag v3 at', null]);
  assert.deepEqual([state.releases.at(-1).draft, state.releases.at(-1).name], [true, undefined], 'and a refused publish changes nothing');
  assert.equal((await call('PATCH', `/repos/o/r/releases/${nowhere.body.id}`, { body: { draft: false, target_commitish: commit } })).status, 200);
  assert.equal(tagOf('v3'), commit, 'a full commit sha is a target');
});

test('releases: target_commitish is a branch or a full commit sha, never another revision expression, and two creates of one tag at once give one release', async () => {
  const { options, dir, commit } = repositories();
  const { state, call } = api({}, options);
  const create = (body) => call('POST', '/repos/o/r/releases', { body });
  for (const target of ['main~0', '@', 'main@{0}', 'HEAD', commit.slice(0, 12), 'b'.repeat(40), 7, '']) {
    assert.equal((await create({ tag_name: 'v1', target_commitish: target })).status, 422, `target ${JSON.stringify(target)}`);
  }
  const tree = git(dir, 'rev-parse', `${commit}^{tree}`);
  assert.equal((await create({ tag_name: 'v1', target_commitish: tree })).status, 422, 'a full sha that is not a commit');
  assert.equal((await create({ tag_name: 7 })).status, 422, 'a tag_name that is not a string');
  assert.equal((await create({ tag_name: 'v1', target_commitish: null })).status, 201, 'null: the default branch');
  assert.equal(git(dir, 'rev-parse', 'refs/tags/v1'), commit);
  assert.equal((await create({ tag_name: 'v2', target_commitish: commit })).status, 201);

  const both = await Promise.all([create({ tag_name: 'v3' }), create({ tag_name: 'v3' })]);
  assert.deepEqual(both.map((answer) => answer.status).sort(), [201, 422]);
  assert.equal(state.releases.filter((item) => item.tag_name === 'v3').length, 1, 'one release on the tag');
});

test('releases: every response carries the fields GitHub always sends, a draft alone has no published_at', async () => {
  const { options } = repositories();
  const { call } = api({
    releases: [
      { id: 1, repository: 'o/r', tag_name: 'v1', assets: [{ id: 4, name: 'a.apk', size: 3 }] },
      { id: 2, repository: 'o/r', tag_name: 'v2', draft: true, assets: [{ id: 5, name: 'b', size: 1, label: 'B', content_type: 'text/plain', download_count: 2, created_at: '2025-02-02T00:00:00Z', updated_at: '2025-03-03T00:00:00Z', uploader: { login: 'me', id: 1, type: 'User' } }, { id: 6, name: 'c', size: 1, created_at: '2025-02-02T00:00:00Z' }] },
      { id: 3, repository: 'o/r', tag_name: 'v3', author: { login: 'me', id: 1, type: 'User' }, created_at: '2025-01-01T00:00:00Z', published_at: '2025-01-02T00:00:00Z', target_commitish: 'dev', immutable: true },
    ],
  }, options);
  const releaseFields = ['id', 'node_id', 'tag_name', 'target_commitish', 'name', 'body', 'draft', 'prerelease', 'created_at', 'published_at', 'author', 'html_url', 'url', 'assets_url', 'upload_url', 'tarball_url', 'zipball_url', 'assets'];
  const assetFields = ['id', 'name', 'label', 'content_type', 'state', 'size', 'download_count', 'created_at', 'updated_at', 'browser_download_url', 'uploader'];
  const check = (release, where) => {
    for (const field of releaseFields) assert.ok(field in release, `${where}: ${field}`);
    for (const field of ['id', 'login', 'type']) assert.ok(release.author?.[field] !== undefined, `${where}: author.${field}`);
    for (const asset of release.assets) for (const field of assetFields) assert.ok(field in asset, `${where}: asset ${asset.name} ${field}`);
    assert.equal(release.draft ? release.published_at : typeof release.published_at, release.draft ? null : 'string', `${where}: published_at`);
  };
  const created = await call('POST', '/repos/o/r/releases', { body: { tag_name: 'v4' } });
  const draft = await call('POST', '/repos/o/r/releases', { body: { tag_name: 'v5', draft: true } });
  const list = await call('GET', '/repos/o/r/releases');
  const byTag = await call('GET', '/repos/o/r/releases/2');
  const edited = await call('PATCH', '/repos/o/r/releases/1', { body: { name: 'One' } });
  for (const [where, release] of [['created', created.body], ['draft', draft.body], ['by id', byTag.body], ['edited', edited.body], ...list.body.map((item) => [`list ${item.tag_name}`, item])]) check(release, where);
  assert.equal(draft.body.published_at, null);
  assert.equal(created.body.published_at, created.body.created_at);
  assert.deepEqual(byTag.body.assets.map((asset) => [asset.label, asset.content_type, asset.download_count, asset.created_at, asset.updated_at, asset.uploader.login]), [['B', 'text/plain', 2, '2025-02-02T00:00:00Z', '2025-03-03T00:00:00Z', 'me'], ['', 'application/octet-stream', 0, '2025-02-02T00:00:00Z', '2025-02-02T00:00:00Z', 'github-actions[bot]']]);
  const seeded = list.body.find((item) => item.tag_name === 'v3');
  assert.deepEqual([seeded.author.login, seeded.created_at, seeded.published_at, seeded.target_commitish, seeded.immutable], ['me', '2025-01-01T00:00:00Z', '2025-01-02T00:00:00Z', 'dev', true]);
  assert.equal(list.body.find((item) => item.tag_name === 'v1').assets[0].uploader.login, 'github-actions[bot]');
  assert.equal(seeded.tarball_url, 'https://api.github.com/repos/o/r/tarball/v3');
  const fastlane = await call('GET', '/repos/fastlane/fastlane/releases');
  check(fastlane.body[0], 'fastlane');
});

test('runs: list by head_sha and status, read one, cancel, rerun the failed jobs, and each one that is not there', async () => {
  const { options } = repositories();
  const { state, call } = api({
    runs: [
      { id: 1, repository: 'o/r', workflow: 'ci.yml', head_sha: SHA, status: 'in_progress' },
      { id: 2, repository: 'o/r', workflow: 'ci.yml', head_sha: 'b'.repeat(40), status: 'completed', conclusion: 'failure', head_branch: 'x', event: 'pull_request' },
      { id: 3, repository: 'o/other', workflow: 'ci.yml', head_sha: SHA, status: 'in_progress' },
      { id: 4, repository: 'o/r', workflow: 'ci.yml', head_sha: SHA, status: 'completed', conclusion: 'success' },
      { id: 5, repository: 'o/r', workflow: 'ci.yml', head_sha: SHA, status: 'completed', conclusion: 'timed_out' },
    ],
  }, options);
  assert.deepEqual((await call('GET', '/repos/o/r/actions/runs')).body.total_count, 4);
  assert.equal((await call('GET', '/repos/o/missing/actions/runs')).status, 404, 'a repository not there');
  const listed = await call('GET', `/repos/o/r/actions/runs?head_sha=${SHA}&status=in_progress&per_page=100`);
  assert.deepEqual(listed.body.workflow_runs.map((run) => [run.id, run.head_branch, run.event, run.conclusion]), [[1, 'main', 'push', null]]);
  assert.equal((await call('GET', '/repos/o/r/actions/runs?status=queued')).body.total_count, 0);
  const one = await call('GET', '/repos/o/r/actions/runs/2');
  assert.deepEqual([one.body.conclusion, one.body.head_branch, one.body.path, one.body.workflow_id], ['failure', 'x', '.github/workflows/ci.yml', workflowId('ci.yml')]);
  assert.equal((await call('GET', '/repos/o/r/actions/runs/3')).status, 404);

  assert.equal((await call('POST', '/repos/o/r/actions/runs/1/cancel')).status, 202);
  assert.deepEqual([state.runs[0].status, state.runs[0].conclusion], ['completed', 'cancelled']);
  const finished = await call('POST', '/repos/o/r/actions/runs/4/cancel');
  assert.deepEqual([finished.status, finished.body.message], [409, 'Cannot cancel a workflow run that is completed.'], 'a finished run is a 409');
  assert.deepEqual([state.runs[3].status, state.runs[3].conclusion], ['completed', 'success'], 'and keeps its conclusion');
  assert.equal((await call('POST', '/repos/o/r/actions/runs/1/cancel')).status, 409, 'a run cancelled once is finished');
  assert.equal((await call('POST', '/repos/o/r/actions/runs/9/cancel')).status, 404);

  assert.equal((await call('POST', '/repos/o/r/actions/runs/2/rerun-failed-jobs')).status, 201);
  assert.deepEqual([state.runs[1].status, state.runs[1].conclusion, state.runs[1].reruns], ['queued', null, 1]);
  const running = await call('POST', '/repos/o/r/actions/runs/2/rerun-failed-jobs');
  assert.deepEqual([running.status, running.body.message], [403, 'This workflow is already running'], 'a run re-queued is not finished');
  const succeeded = await call('POST', '/repos/o/r/actions/runs/4/rerun-failed-jobs');
  assert.deepEqual([succeeded.status, succeeded.body.message], [403, 'This workflow run has no failed jobs to re-run']);
  assert.equal((await call('POST', '/repos/o/r/actions/runs/1/rerun-failed-jobs')).status, 201, 'a cancelled run');
  assert.equal((await call('POST', '/repos/o/r/actions/runs/5/rerun-failed-jobs')).status, 201, 'a run that timed out');
  assert.deepEqual(state.runs.map((run) => run.reruns), [1, 1, undefined, undefined, 1]);
  assert.equal((await call('POST', '/repos/o/r/actions/runs/9/rerun-failed-jobs')).status, 404);
});

test('lists come a page at a time: per_page (30 unless asked, 100 at most) and page, and a Link header to the others', async () => {
  const { options, dir, commit } = repositories();
  const runs = Array.from({ length: 5 }, (_, index) => ({ id: index + 1, repository: 'o/r', workflow: 'ci.yml', head_sha: SHA, status: 'completed', conclusion: 'success' }));
  const releases = Array.from({ length: 31 }, (_, index) => ({ id: index + 1, repository: 'o/r', tag_name: `v${index + 1}` }));
  const { call } = api({ runs, releases }, options);
  const link = (url) => `<https://api.github.com${url}>`;

  const first = await call('GET', '/repos/o/r/actions/runs?head_sha=' + SHA + '&per_page=2');
  assert.deepEqual([first.body.total_count, first.body.workflow_runs.map((run) => run.id)], [5, [1, 2]]);
  assert.equal(first.headers.link, `${link(`/repos/o/r/actions/runs?head_sha=${SHA}&per_page=2&page=2`)}; rel="next", ${link(`/repos/o/r/actions/runs?head_sha=${SHA}&per_page=2&page=3`)}; rel="last"`);
  const middle = await call('GET', '/repos/o/r/actions/runs?per_page=2&page=2');
  assert.deepEqual(middle.body.workflow_runs.map((run) => run.id), [3, 4]);
  assert.equal(
    middle.headers.link,
    ['next', 'last', 'first', 'prev'].map((rel, index) => `${link(`/repos/o/r/actions/runs?per_page=2&page=${[3, 3, 1, 1][index]}`)}; rel="${rel}"`).join(', '),
  );
  const last = await call('GET', '/repos/o/r/actions/runs?per_page=2&page=3');
  assert.deepEqual([last.body.workflow_runs.map((run) => run.id), last.headers.link.includes('rel="next"')], [[5], false]);
  const past = await call('GET', '/repos/o/r/actions/runs?per_page=2&page=9');
  assert.deepEqual([past.body.total_count, past.body.workflow_runs], [5, []], 'past the last page, none');
  assert.match(past.headers.link, /page=3>; rel="prev"/);
  assert.equal((await call('GET', '/repos/o/r/actions/runs')).headers.link, undefined, 'one page has no Link');

  const defaults = await call('GET', '/repos/o/r/releases');
  assert.deepEqual([defaults.body.length, defaults.body[0].tag_name], [30, 'v31'], '30 a page, newest first');
  assert.match(defaults.headers.link, /\/repos\/o\/r\/releases\?per_page=30&page=2>; rel="next"/);
  assert.deepEqual((await call('GET', '/repos/o/r/releases?page=2')).body.map((release) => release.tag_name), ['v1']);
  assert.equal((await call('GET', '/repos/o/r/releases?per_page=500')).body.length, 31, 'at most 100 a page');
  for (const query of ['?per_page=0', '?per_page=x&page=x', '?per_page=-5&page=-1']) {
    assert.equal((await call('GET', `/repos/o/r/releases${query}`)).body[0].tag_name, 'v31', `${query} is the first page of the default size`);
  }

  for (const tag of ['t1', 't2', 't3']) git(dir, 'tag', tag, commit);
  const tags = await call('GET', '/repos/o/r/tags?per_page=2&page=2');
  assert.deepEqual([tags.body.map((tag) => tag.name), tags.headers.link.includes('rel="prev"')], [['t3'], true]);
});

test("runs: act's own run, which codeql-action reads for its analysis key, is the current run at HEAD; a seeded run of that id wins", async () => {
  const { options, commit } = repositories();
  const { call } = api({}, options);
  const current = await call('GET', `/repos/o/r/actions/runs/${ACT_RUN_ID}?exclude_pull_requests=true`);
  assert.deepEqual(
    [current.status, current.body.id, current.body.path, current.body.status, current.body.head_sha, current.body.workflow_url],
    [200, ACT_RUN_ID, `.github/workflows/${ACT_WORKFLOW}`, 'in_progress', commit, undefined],
  );
  assert.equal((await call('GET', `/repos/o/missing/actions/runs/${ACT_RUN_ID}`)).status, 404, 'no such repository');
  assert.equal((await call('GET', '/repos/o/r/actions/runs/2')).status, 404, 'any other id is only a seeded run');
  const seeded = api({ runs: [{ id: ACT_RUN_ID, repository: 'o/r', workflow: 'ci.yml', head_sha: SHA, status: 'completed' }] }, options);
  assert.equal((await seeded.call('GET', `/repos/o/r/actions/runs/${ACT_RUN_ID}`)).body.path, '.github/workflows/ci.yml');
});

const DISPATCHABLE = 'name: CI\non:\n  # started by hand too\n  push:\n  workflow_dispatch:\n    inputs: {}\n';

test('workflows: looked up by a file name the default branch holds, their runs by commit, and a dispatch at a ref whose file has the trigger; each refusal', async () => {
  const { options, dir, commit } = repositories({ '.github/workflows/ci.yml': DISPATCHABLE, '.github/workflows/push-only.yml': 'on: push\n' });
  const { state, call } = api({
    runs: [
      { id: 1, repository: 'o/r', workflow: 'ci.yml', head_sha: SHA, status: 'completed', conclusion: 'success' },
      { id: 2, repository: 'o/r', workflow: 'cd.yml', head_sha: SHA, status: 'completed', conclusion: 'success' },
    ],
  }, options);
  const id = workflowId('ci.yml');
  const dispatch = (body, repository = 'o/r', workflow = id) => call('POST', `/repos/${repository}/actions/workflows/${workflow}/dispatches`, { body });
  assert.equal((await dispatch({ ref: 'main' }, 'o/r', workflowId('push-only.yml'))).status, 404, 'an id never looked up, of no seeded run');
  const workflow = await call('GET', '/repos/o/r/actions/workflows/ci.yml');
  assert.deepEqual(workflow.body, { id, name: 'ci.yml', path: '.github/workflows/ci.yml', state: 'active' });
  assert.equal((await call('GET', '/repos/o/r/actions/workflows/nope.yml')).status, 404, 'a file the default branch lacks');
  assert.equal((await call('GET', '/repos/o/missing/actions/workflows/ci.yml')).status, 404, 'a repository not there');
  assert.equal((await call('GET', `/repos/o/other/actions/workflows/${id}`)).status, 404, 'an id looked up in another repository');
  assert.deepEqual((await call('GET', `/repos/o/r/actions/workflows/${id}/runs?head_sha=${SHA}`)).body.workflow_runs.map((run) => run.id), [1]);
  assert.equal((await call('GET', `/repos/o/r/actions/workflows/${id}/runs?head_sha=${'c'.repeat(40)}`)).body.total_count, 0);
  assert.equal((await call('GET', `/repos/o/r/actions/workflows/${id}/runs`)).body.total_count, 1);
  assert.equal((await call('GET', `/repos/o/r/actions/workflows/${workflowId('nope.yml')}/runs`)).status, 404, 'the runs of a workflow it does not know');

  const refused = async (body, message) => {
    const answered = await dispatch(body);
    assert.deepEqual([answered.status, answered.body.message], [422, message], JSON.stringify(body));
  };
  for (const body of [{}, { ref: '' }, { ref: 7 }, { ref: 'ma\0in' }]) await refused(body, 'Invalid request.\n\n"ref" wasn\'t supplied.');
  await refused({ ref: 'gone' }, 'No ref found for: gone');
  await refused({ ref: 'refs/heads/gone' }, 'No ref found for: refs/heads/gone');
  branch(dir, 'no-trigger', { '.github/workflows/ci.yml': 'on: push\n' });
  await refused({ ref: 'no-trigger' }, "Workflow does not have 'workflow_dispatch' trigger");
  branch(dir, 'no-file', { '.github/workflows/ci.yml': null });
  assert.equal((await dispatch({ ref: 'no-file' })).status, 404, 'a file the ref lacks');
  await call('GET', '/repos/o/r/actions/workflows/push-only.yml');
  const pushOnly = await dispatch({ ref: 'main' }, 'o/r', workflowId('push-only.yml'));
  assert.deepEqual([pushOnly.status, pushOnly.body.message], [422, "Workflow does not have 'workflow_dispatch' trigger"]);
  assert.equal((await dispatch({ ref: 'main' }, 'o/missing')).status, 404, 'a repository not there');
  assert.deepEqual(state.dispatches, [], 'a refused dispatch records nothing');

  branch(dir, 'release-please--main', { '.github/workflows/ci.yml': 'on:\n  workflow_dispatch:\n    inputs:\n      a:\n        type: string\n' });
  git(dir, 'tag', 'v1', commit);
  for (const body of [{ ref: 'release-please--main', inputs: { a: '1' } }, { ref: 'main' }, { ref: 'v1' }, { ref: 'refs/heads/main' }]) {
    assert.equal((await dispatch(body)).status, 204, JSON.stringify(body));
  }
  assert.deepEqual(state.dispatches, [
    { repository: 'o/r', workflow: 'ci.yml', ref: 'release-please--main', inputs: { a: '1' } },
    { repository: 'o/r', workflow: 'ci.yml', ref: 'main', inputs: {} },
    { repository: 'o/r', workflow: 'ci.yml', ref: 'v1', inputs: {} },
    { repository: 'o/r', workflow: 'ci.yml', ref: 'refs/heads/main', inputs: {} },
  ]);
});

test('declaresWorkflowDispatch reads the top-level on: key, inline or one level under it', () => {
  for (const text of [
    'on: workflow_dispatch',
    'on: [push, workflow_dispatch]  # by hand too',
    'on: { push: {}, workflow_dispatch: {} }',
    '"on": workflow_dispatch',
    "name: x\r\n'on':\r\n  workflow_dispatch:\r\njobs: {}\r\n",
    DISPATCHABLE,
    'on:\n  push:\n    branches: [main]\n\n  # a comment\n  workflow_dispatch: # a comment\njobs:\n',
    'on:\n- push\n- workflow_dispatch\n',
    'on:\n  - "workflow_dispatch"\n',
  ]) {
    assert.equal(declaresWorkflowDispatch(text), true, text);
  }
  for (const text of [
    '',
    'name: x\njobs:\n  workflow_dispatch:\n',
    'on: push',
    'on: [push] # workflow_dispatch',
    'on: my_workflow_dispatch',
    'on:\n  push:\n    workflow_dispatch:\n  pull_request:\n',
    'on:\n  # workflow_dispatch:\n  push:\n',
    'on:\n',
    'on:\njobs:\n  workflow_dispatch:\n',
  ]) {
    assert.equal(declaresWorkflowDispatch(text), false, text);
  }
});

test('workflowDispatchInputs reads the inputs of the workflow_dispatch trigger in block form: none, required, defaulted; null without the trigger; flow-form inputs throw', () => {
  for (const text of ['on: workflow_dispatch', 'on: [push, workflow_dispatch]', 'on:\n  - workflow_dispatch\n', 'on:\n  workflow_dispatch:\n', 'on:\n  workflow_dispatch: {}\n', 'on:\n  workflow_dispatch: null\n', DISPATCHABLE, 'on:\n  workflow_dispatch:\n    inputs: ~\n']) {
    assert.deepEqual(workflowDispatchInputs(text), {}, text);
  }
  for (const text of ['on: push', 'on:\n', 'on:\n  push\n    branches: x\n  pull_request:\n']) assert.equal(workflowDispatchInputs(text), null, text);
  const template = [
    'name: CD',
    'on:',
    '  push:',
    '    tags: ["v*"]',
    '  workflow_dispatch:',
    '    inputs:',
    '      channel: # the update channel',
    '        description: |',
    '          Which channel',
    '          required: true',
    '        type: choice',
    '        required: true',
    '        default: internal',
    '        options: [internal, beta]',
    '      "ref":',
    '        description: Commit, branch or tag',
    '        required: True',
    '      rollout:',
    '        required: false',
    "        default: '10'",
    '      dry_run:',
    'jobs:',
    '  x:',
    '    runs-on: ubuntu-latest',
  ].join('\n');
  assert.deepEqual(workflowDispatchInputs(template), {
    channel: { required: true, defaulted: true, type: 'choice', options: ['internal', 'beta'] },
    ref: { required: true, defaulted: false, type: 'string' },
    rollout: { required: false, defaulted: true, type: 'string' },
    dry_run: { required: false, defaulted: false, type: 'string' },
  });
  const typed = [
    'on:',
    '  workflow_dispatch:',
    '    inputs:',
    '      track:',
    '        type: "choice"',
    '        options:',
    '          - internal',
    "          - 'production'",
    '      compact:',
    '        type: choice',
    '        options:',
    '        - a',
    '        - "b"',
    '        required: false',
    '      flow:',
    "        type: 'choice'",
    '        options: ["x", y, ]',
    '      bare:',
    '        type: choice',
    '      dry:',
    '        type: boolean',
    '        default: false',
  ].join('\n');
  assert.deepEqual(workflowDispatchInputs(typed), {
    track: { required: false, defaulted: false, type: 'choice', options: ['internal', 'production'] },
    compact: { required: false, defaulted: false, type: 'choice', options: ['a', 'b'] },
    flow: { required: false, defaulted: false, type: 'choice', options: ['x', 'y'] },
    bare: { required: false, defaulted: false, type: 'choice', options: [] },
    dry: { required: false, defaulted: true, type: 'boolean' },
  }, 'a quoted type, options in a block sequence (indented or not) or a flow one, a choice without options, a boolean');
  for (const text of ['on: { workflow_dispatch: { inputs: { a: {} } } }', 'on:\n  workflow_dispatch: { inputs: { a: {} } }\n', 'on:\n  workflow_dispatch:\n    inputs: { a: {} }\n']) {
    assert.throws(() => workflowDispatchInputs(text), /only in block form/, text);
  }
  assert.deepEqual(workflowDispatchInputs('on:\n  workflow_dispatch: { }\n  push: {}\n'), {}, 'an empty flow mapping');
  assert.deepEqual(workflowDispatchInputs('on:\n  workflow_dispatch: something\n'), {}, 'a value that names no inputs');
});

test('a dispatch passes only the inputs the workflow declares at its ref, every required one without a default, and a choice among its options or a boolean true or false: GitHub 422 otherwise', async () => {
  const declaring = 'on:\n  workflow_dispatch:\n    inputs:\n      tag:\n        required: true\n      channel:\n        required: true\n        default: internal\n      note:\n        type: string\n';
  const { options, dir } = repositories({ '.github/workflows/cd.yml': declaring, '.github/workflows/plain.yml': 'on: workflow_dispatch\n' });
  const { state, call } = api({}, options);
  await call('GET', '/repos/o/r/actions/workflows/cd.yml');
  await call('GET', '/repos/o/r/actions/workflows/plain.yml');
  const dispatch = (workflow, body) => call('POST', `/repos/o/r/actions/workflows/${workflowId(workflow)}/dispatches`, { body });
  const refused = async (workflow, body, message) => {
    const answered = await dispatch(workflow, body);
    assert.deepEqual([answered.status, answered.body.message, answered.body.documentation_url], [422, message, 'https://docs.github.com/rest/actions/workflows#create-a-workflow-dispatch-event'], JSON.stringify(body));
  };
  await refused('plain.yml', { ref: 'main', inputs: { x: '1' } }, 'Unexpected inputs provided: ["x"]');
  await refused('cd.yml', { ref: 'main', inputs: { tag: 'v1', x: '1', y: '2' } }, 'Unexpected inputs provided: ["x","y"]');
  await refused('cd.yml', { ref: 'main' }, "Required input 'tag' not provided");
  await refused('cd.yml', { ref: 'main', inputs: { channel: 'beta' } }, "Required input 'tag' not provided");
  for (const inputs of [null, ['tag'], 'tag=v1']) await refused('cd.yml', { ref: 'main', inputs }, `Invalid request.\n\nFor 'properties/inputs', ${JSON.stringify(inputs)} is not an object.`);
  assert.deepEqual(state.dispatches, [], 'a refused dispatch records nothing');
  assert.equal((await dispatch('cd.yml', { ref: 'main', inputs: { tag: 'v1' } })).status, 204, 'a defaulted required input may be left out, an optional one too');
  assert.equal((await dispatch('cd.yml', { ref: 'main', inputs: { tag: 'v1', channel: 'beta', note: 'n' } })).status, 204);
  assert.equal((await dispatch('plain.yml', { ref: 'main' })).status, 204, 'no inputs: an empty object');
  branch(dir, 'later', { '.github/workflows/plain.yml': 'on:\n  workflow_dispatch:\n    inputs:\n      x:\n        required: false\n' });
  assert.equal((await dispatch('plain.yml', { ref: 'later', inputs: { x: '1' } })).status, 204, 'the inputs are those of the file at the ref');
  assert.deepEqual(state.dispatches.map((item) => [item.workflow, item.ref, item.inputs]), [
    ['cd.yml', 'main', { tag: 'v1' }],
    ['cd.yml', 'main', { tag: 'v1', channel: 'beta', note: 'n' }],
    ['plain.yml', 'main', {}],
    ['plain.yml', 'later', { x: '1' }],
  ]);
  const typed = 'on:\n  workflow_dispatch:\n    inputs:\n      track:\n        type: choice\n        options: [internal, production]\n      dry:\n        type: boolean\n      note:\n        type: string\n';
  branch(dir, 'typed', { '.github/workflows/plain.yml': typed });
  const typedCall = (inputs) => dispatch('plain.yml', { ref: 'typed', inputs });
  for (const [inputs, value, name] of [[{ track: 'nightly' }, 'nightly', 'track'], [{ track: 'internal', dry: 'maybe' }, 'maybe', 'dry'], [{ dry: 1 }, '1', 'dry'], [{ track: 'Internal' }, 'Internal', 'track']]) {
    await refused('plain.yml', { ref: 'typed', inputs }, `Provided value '${value}' for input '${name}' not in the list of allowed values`);
  }
  for (const inputs of [{ track: 'production', dry: 'true', note: 'anything' }, { dry: false }, { dry: true }, { dry: 'false' }, {}]) {
    assert.equal((await typedCall(inputs)).status, 204, `allowed: ${JSON.stringify(inputs)}`);
  }
  assert.equal(state.dispatches.length, 9, 'only the allowed ones recorded');
  branch(dir, 'flow', { '.github/workflows/plain.yml': 'on: { workflow_dispatch: { inputs: { x: {} } } }\n' });
  await assert.rejects(dispatch('plain.yml', { ref: 'flow' }), /only in block form/, 'inputs it cannot read fail loudly');
});

test('repositoryDirectory finds a bare repository in any case, spelled as on disk, and only a whole name; repositoryName reads the canonical name back', () => {
  const root = mkdtempSync(path.join(scratch, 'case-'));
  mkdirSync(path.join(root, 'Blink', 'Mobile-App.git'), { recursive: true });
  mkdirSync(path.join(root, 'Blink', 'other.git'), { recursive: true });
  const found = path.join(root, 'Blink', 'Mobile-App.git');
  for (const [owner, name] of [['Blink', 'Mobile-App'], ['blink', 'mobile-app'], ['BLINK', 'MOBILE-APP']]) assert.equal(repositoryDirectory(root, owner, name), found, `${owner}/${name}`);
  assert.equal(repositoryName(found), 'Blink/Mobile-App');
  for (const [owner, name] of [['blink', 'missing'], ['nobody', 'mobile-app'], ['..', 'x'], ['blink', '../other'], [undefined, 'x'], ['blink', 7]]) {
    assert.equal(repositoryDirectory(root, owner, name), null, `${owner}/${name}`);
  }
  assert.equal(repositoryDirectory(path.join(root, 'none'), 'Blink', 'Mobile-App'), null, 'a directory of repositories that is not there');
});

test('owner and repository names are case-insensitive: REST paths, uploads and GraphQL variables reach the repository and its state, answered by its canonical name', async () => {
  const { options, dir, commit } = repositories({ '.github/workflows/ci.yml': 'on: workflow_dispatch\n' });
  const root = path.dirname(path.dirname(dir));
  execFileSync('git', ['clone', '-q', '--bare', dir, path.join(root, 'Blink', 'Mobile-App.git')]);
  const { state, call } = api({
    pulls: [{ repository: 'blink/mobile-app', number: 1, title: 'seeded in lower case', headRefName: 'x' }],
    runs: [{ id: 5, repository: 'BLINK/MOBILE-APP', workflow: 'ci.yml', head_sha: SHA, status: 'completed', conclusion: 'failure' }],
    releases: [{ id: 3, repository: 'nobody/gone', tag_name: 'v0' }],
  }, options);
  assert.deepEqual([state.pulls[0].repository, state.runs[0].repository, state.releases[0].repository], ['Blink/Mobile-App', 'Blink/Mobile-App', 'nobody/gone'], 'a seed is keyed by the canonical name; a repository not there is left as given');
  const repository = await call('GET', '/repos/blink/MOBILE-app');
  assert.deepEqual([repository.status, repository.body.full_name], [200, 'Blink/Mobile-App']);
  assert.equal((await call('GET', '/repos/Blink/Mobile-App/installation')).body.account.login, 'Blink');
  assert.equal((await call('GET', '/repos/blink/mobile-app/installation')).body.account.login, 'Blink');
  const created = await call('POST', '/repos/BLINK/mobile-APP/releases', { body: { tag_name: 'v1' } });
  assert.deepEqual([created.status, created.body.html_url, created.body.url], [201, 'https://github.com/Blink/Mobile-App/releases/tag/v1', `https://api.github.com/repos/Blink/Mobile-App/releases/${created.body.id}`]);
  assert.equal(state.releases.at(-1).repository, 'Blink/Mobile-App');
  assert.equal((await call('GET', '/repos/blink/mobile-app/releases/tags/v1')).body.id, created.body.id);
  assert.equal((await call('POST', '/repos/blink/mobile-app/releases', { body: { tag_name: 'v1' } })).status, 422, 'the same repository: its tag is taken');
  const upload = await call('POST', `/repos/blink/MOBILE-APP/releases/${created.body.id}/assets?name=a.txt`, { body: 'a', headers: { host: 'uploads.github.com', authorization: TOKEN, 'content-type': 'text/plain' } });
  assert.deepEqual([upload.status, upload.body.browser_download_url], [201, 'https://github.com/Blink/Mobile-App/releases/download/v1/a.txt']);
  assert.equal((await call('GET', '/repos/blink/mobile-app/actions/runs')).body.total_count, 1);
  assert.equal((await call('GET', '/repos/blink/mobile-app/pulls')).body[0].html_url, 'https://github.com/Blink/Mobile-App/pull/1');
  assert.equal((await call('GET', '/repos/BLINK/MOBILE-APP/actions/workflows/ci.yml')).status, 200);
  assert.equal((await call('POST', `/repos/blink/mobile-app/actions/workflows/${workflowId('ci.yml')}/dispatches`, { body: { ref: 'main' } })).status, 204);
  assert.equal(state.dispatches.at(-1).repository, 'Blink/Mobile-App');
  assert.equal((await call('GET', '/repos/blink/mobile-app/git/ref/heads/main')).body.object.sha, commit);
  assert.equal((await call('GET', '/repos/fastlane/FASTLANE/releases')).status, 404, 'a repository not there keeps the spelling it was asked by');

  const graphql = async (query, variables) => (await call('POST', '/graphql', { body: { query, variables } })).body;
  assert.equal((await graphql('query RepositoryReleaseByTag { x }', { owner: 'blink', name: 'MOBILE-APP', tagName: 'v1' })).data.repository.release.databaseId, created.body.id);
  assert.deepEqual((await graphql('query RepositoryReleaseList { x }', { owner: 'BLINK', name: 'mobile-app' })).data.repository.releases.nodes.map((node) => node.tagName), ['v1']);
  assert.deepEqual((await graphql('query releases { x }', { owner: 'blink', repo: 'mobile-app' })).data.repository.releases.nodes.map((node) => node.url), ['https://github.com/Blink/Mobile-App/releases/tag/v1']);
  assert.equal((await graphql('query PullRequestByNumber { x }', { owner: 'blink', repo: 'mobile-app', pr_number: 1 })).data.repository.pullRequest.url, 'https://github.com/Blink/Mobile-App/pull/1');
  assert.equal((await graphql('query PullRequestProjectItems { x }', { owner: 'BLINK', name: 'MOBILE-APP', number: 1 })).data.repository.pullRequest.projectItems.totalCount, 0);
  assert.equal((await graphql('query PullRequestSearch { x }', { q: 'repo:blink/MOBILE-APP is:open' })).data.search.issueCount, 1);
  assert.equal((await graphql('query RepositoryReleaseList { x }', { owner: 'blink', name: 'missing' })).errors[0].message, "Could not resolve to a Repository with the name 'blink/missing'.");
});

test('drafts: their URLs name the untagged form until published; two drafts may share a tag_name, the first published takes the tag and publishing the second is a 422', async () => {
  const { options, dir, commit } = repositories();
  const { state, call } = api({}, options);
  const first = await call('POST', '/repos/o/r/releases', { body: { tag_name: 'v1', draft: true } });
  const second = await call('POST', '/repos/o/r/releases', { body: { tag_name: 'v1', draft: true } });
  assert.deepEqual([first.status, second.status], [201, 201], 'a draft holds no tag, so another may name it');
  const untagged = untaggedName({ repository: 'o/r', id: first.body.id });
  assert.match(untagged, /^untagged-[0-9a-f]{20}$/);
  assert.notEqual(untagged, untaggedName({ repository: 'o/r', id: second.body.id }), 'each draft its own');
  assert.equal(first.body.html_url, `https://github.com/o/r/releases/tag/${untagged}`);
  assert.equal(first.body.upload_url, `https://uploads.github.com/repos/o/r/releases/${first.body.id}/assets{?name,label}`, 'the upload URL names the id, draft or not');
  const asset = await call('POST', `/repos/o/r/releases/${first.body.id}/assets?name=app.aab`, { body: 'x', headers: { host: 'uploads.github.com', authorization: TOKEN, 'content-type': 'application/octet-stream' } });
  assert.equal(asset.body.browser_download_url, `https://github.com/o/r/releases/download/${untagged}/app.aab`);
  const graphql = async (query, variables) => (await call('POST', '/graphql', { body: { query, variables } })).body;
  assert.deepEqual((await graphql('query RepositoryReleaseByTag { x }', { owner: 'o', name: 'r', tagName: 'v1' })).data.repository.release, { databaseId: first.body.id, isDraft: true }, 'of two drafts, the first');

  const published = await call('PATCH', `/repos/o/r/releases/${first.body.id}`, { body: { draft: false } });
  assert.deepEqual([published.status, published.body.html_url, published.body.assets[0].browser_download_url], [200, 'https://github.com/o/r/releases/tag/v1', 'https://github.com/o/r/releases/download/v1/app.aab']);
  assert.equal(git(dir, 'rev-parse', 'refs/tags/v1'), commit, 'publishing makes the tag');
  assert.deepEqual((await graphql('query RepositoryReleaseByTag { x }', { owner: 'o', name: 'r', tagName: 'v1' })).data.repository.release, { databaseId: first.body.id, isDraft: false });
  const third = await call('POST', '/repos/o/r/releases', { body: { tag_name: 'v1', draft: true } });
  assert.deepEqual([third.status, third.body.errors], [422, [{ resource: 'Release', code: 'already_exists', field: 'tag_name' }]], 'a draft on a published release\'s tag (the conservative reading)');
  const again = await call('PATCH', `/repos/o/r/releases/${second.body.id}`, { body: { draft: false } });
  assert.deepEqual([again.status, again.body.errors], [422, [{ resource: 'Release', code: 'already_exists', field: 'tag_name' }]], 'the tag is taken');
  assert.match(again.body.documentation_url, /update-a-release$/);
  assert.equal(state.releases.find((item) => item.id === second.body.id).draft, true, 'and it stays a draft');
  const renamed = await call('PATCH', `/repos/o/r/releases/${second.body.id}`, { body: { name: 'still a draft' } });
  assert.equal(renamed.status, 200, 'an edit that does not publish is not judged by the tag');
  const moved = await call('PATCH', `/repos/o/r/releases/${second.body.id}`, { body: { tag_name: 'v2', draft: false } });
  assert.deepEqual([moved.status, moved.body.tag_name, git(dir, 'rev-parse', 'refs/tags/v2')], [200, 'v2', commit], 'published on a tag of its own');

  const draft = await call('POST', '/repos/o/r/releases', { body: { tag_name: 'v3', draft: true } });
  const release = await call('POST', '/repos/o/r/releases', { body: { tag_name: 'v3' } });
  assert.equal(release.status, 201, "a published release may take a draft's tag_name");
  assert.equal((await call('PATCH', `/repos/o/r/releases/${draft.body.id}`, { body: { draft: false } })).status, 422, 'and the draft can no longer be published on it');
  assert.equal((await call('PATCH', `/repos/o/r/releases/${draft.body.id}`, { body: { tag_name: 'v1' } })).status, 422, "nor moved onto a published release's tag");
});

test('the App installation and its token, and SARIF uploads with their processing status; a repository not there is a 404, a SARIF upload without its commit, ref or SARIF a 422', async () => {
  const { options } = repositories();
  const { state, call } = api({}, options);
  assert.deepEqual((await call('GET', '/repos/o/r/installation')).body.account, { login: 'o' });
  assert.equal((await call('GET', '/repos/o/missing/installation')).status, 404);
  const upload = { commit_sha: SHA, ref: 'refs/heads/main', sarif: 'H4sI' };
  assert.equal((await call('POST', '/repos/o/missing/code-scanning/sarifs', { body: upload })).status, 404);
  for (const [field, value] of [['commit_sha', undefined], ['commit_sha', 'short'], ['ref', undefined], ['ref', ''], ['sarif', undefined], ['sarif', 7]]) {
    const refused = await call('POST', '/repos/o/r/code-scanning/sarifs', { body: { ...upload, [field]: value } });
    assert.deepEqual([refused.status, refused.body.message], [422, `Invalid request.\n\n"${field}" wasn't supplied.`], `${field} ${value}`);
  }
  assert.deepEqual(state.sarifs, [], 'a refused upload records nothing');
  const token = await call('POST', '/app/installations/1/access_tokens', { body: {} });
  assert.deepEqual([token.status, token.body.token], [201, 'ghs_fake-installation-token']);
  const sarif = await call('POST', '/repos/o/r/code-scanning/sarifs', { body: { commit_sha: SHA, ref: 'refs/heads/main', sarif: 'H4sI', tool_names: ['semgrep'] } });
  assert.deepEqual(sarif.body, { id: 'sarif-1', url: 'https://api.github.com/repos/o/r/code-scanning/sarifs/sarif-1' });
  assert.deepEqual(state.sarifs, [{ repository: 'o/r', id: 'sarif-1', commit_sha: SHA, ref: 'refs/heads/main', tool_names: ['semgrep'] }]);
  assert.equal((await call('GET', '/repos/o/r/code-scanning/sarifs/sarif-1')).body.processing_status, 'complete');
  assert.equal((await call('GET', '/repos/o/other/code-scanning/sarifs/sarif-1')).status, 404);
});

test('a workflow by its id: one gh was given by file name, or the workflow of a seeded run; any other id is a 404', async () => {
  const { options } = repositories({ '.github/workflows/ci.yml': DISPATCHABLE });
  const { call } = api({ runs: [{ id: 4242, repository: 'o/r', workflow: 'cd-beta.yml', head_sha: SHA, status: 'completed', conclusion: 'failure' }] }, options);
  const seeded = await call('GET', `/repos/o/r/actions/workflows/${workflowId('cd-beta.yml')}`);
  assert.deepEqual([seeded.status, seeded.body], [200, { id: workflowId('cd-beta.yml'), name: 'cd-beta.yml', path: '.github/workflows/cd-beta.yml', state: 'active' }]);
  assert.equal((await call('GET', `/repos/o/r/actions/workflows/${workflowId('ci.yml')}`)).status, 404, 'never given, no run');
  await call('GET', '/repos/o/r/actions/workflows/ci.yml');
  assert.equal((await call('GET', `/repos/o/r/actions/workflows/${workflowId('ci.yml')}`)).body.name, 'ci.yml');
  assert.equal((await call('GET', `/repos/o/other/actions/workflows/${workflowId('cd-beta.yml')}`)).status, 404, "another repository's run");
});

test('the release list: newest first from the state, a repository not there is a 404, and fastlane/fastlane a fixed list of the pinned version', async () => {
  const { options } = repositories();
  const { call } = api(
    { releases: [{ id: 1, repository: 'o/r', tag_name: 'v1' }, { id: 2, repository: 'o/other', tag_name: 'v9' }, { id: 3, repository: 'o/r', tag_name: 'v2' }] },
    options,
  );
  assert.deepEqual((await call('GET', '/repos/o/r/releases?per_page=100')).body.map((release) => release.tag_name), ['v2', 'v1']);
  assert.equal((await call('GET', '/repos/o/missing/releases')).status, 404);
  const fastlane = await call('GET', '/repos/fastlane/fastlane/releases');
  assert.deepEqual([fastlane.status, fastlane.body.map((release) => release.tag_name)], [200, [FASTLANE_VERSION]]);
  assert.match(FASTLANE_VERSION, /^\d+\.\d+\.\d+$/);
});

test("codeql-action's status reports and analyze's upload: the upload lands in sarifs and its status reads complete; a repository not there is a 404", async () => {
  const { options } = repositories();
  const { state, call } = api({}, options);
  const report = await call('PUT', '/repos/o/r/code-scanning/analysis/status', { body: { status: 'starting', action_name: 'init' } });
  assert.deepEqual([report.status, report.body], [200, {}]);
  const upload = await call('PUT', '/repos/o/r/code-scanning/analysis', {
    body: { commit_oid: SHA, ref: 'refs/heads/main', analysis_key: '.github/workflows/act.yml:code-scanning', sarif: 'H4sI', tool_names: ['CodeQL'] },
  });
  assert.deepEqual([upload.status, upload.body], [202, { id: 'sarif-1', url: 'https://api.github.com/repos/o/r/code-scanning/sarifs/sarif-1' }]);
  assert.deepEqual(state.sarifs, [{ repository: 'o/r', id: 'sarif-1', commit_sha: SHA, ref: 'refs/heads/main', tool_names: ['CodeQL'] }]);
  assert.equal((await call('GET', '/repos/o/r/code-scanning/sarifs/sarif-1')).body.processing_status, 'complete');
  assert.equal((await call('PUT', '/repos/o/missing/code-scanning/analysis/status', { body: {} })).status, 404);
  assert.equal((await call('PUT', '/repos/o/missing/code-scanning/analysis', { body: {} })).status, 404);
  assert.equal(state.sarifs.length, 1);
});

test("codeql-action's database upload on uploads.github.com: answered 201 as GitHub lists it, one per language, replaced by the next; no name is a 422, a repository not there a 404", async () => {
  const { options } = repositories();
  const { state, call } = api({}, options);
  const url = (language, query) => `/repos/o/r/code-scanning/codeql/databases/${language}${query}`;
  const upload = (language, query, body, headers) => call('POST', url(language, query), { host: 'uploads.github.com', body, headers });
  const first = await upload('javascript', `?name=javascript-database&commit_oid=${SHA}`, 'PK-zip', { host: 'uploads.github.com', authorization: TOKEN, 'content-type': 'application/zip' });
  assert.deepEqual([first.status, first.body], [
    201,
    {
      id: 1,
      name: 'javascript-database',
      language: 'javascript',
      uploader: { login: 'github-actions[bot]' },
      content_type: 'application/zip',
      size: 6,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
      url: 'https://api.github.com/repos/o/r/code-scanning/codeql/databases/javascript',
      commit_oid: SHA,
    },
  ]);
  const second = await upload('javascript', '?name=javascript-database', 'zip');
  assert.deepEqual([second.status, second.body.id, second.body.commit_oid, second.body.content_type], [201, 2, '', 'application/zip'], 'no commit_oid and no content type');
  await upload('python', `?name=python-database&commit_oid=${SHA}`, 'z');
  assert.deepEqual(
    state.databases.map(({ language, id, size }) => [language, id, size]),
    [['javascript', 2, 3], ['python', 3, 1]],
    "the second javascript upload replaced the first",
  );
  assert.deepEqual([(await upload('javascript', '', 'x')).status, state.databases.length], [422, 2]);
  assert.equal((await call('POST', `/repos/o/missing/code-scanning/codeql/databases/javascript?name=x`, { host: 'uploads.github.com', body: 'x' })).status, 404);
  assert.equal((await call('POST', url('javascript', '?name=x'), { body: 'x' })).handled, false, 'on api.github.com it is not declared');
  assert.equal((await call('GET', url('javascript', ''), { host: 'uploads.github.com' })).handled, false);
});

test('the routes actions/checkout asks are answered from the bare repository, a repository not there is a 404, and git failing throws', async () => {
  const { options } = repositories();
  const { call } = api({}, options);
  assert.deepEqual((await call('GET', '/repos/o/r')).body, { full_name: 'o/r', default_branch: 'main', private: false });
  assert.deepEqual((await call('GET', '/repos/o/r/hash-algorithm')).body, { hash_algorithm: 'sha1' });
  assert.equal((await call('GET', '/repos/o/missing')).status, 404);
  assert.equal((await api().call('GET', '/repos/o/r')).status, 404, 'no repositories by default');
  const broken = api({}, { repository: options.repository, git: async () => ({ code: 3, stdout: Buffer.alloc(0), stderr: 'broke' }) });
  await assert.rejects(broken.call('GET', '/repos/o/r'), /git symbolic-ref exited 3: broke/);
});

test('repositoryView gives one repository flat: refs as given, releases by tag with asset names, the rest filtered', () => {
  const state = initialState({
    releases: [
      { id: 1, repository: 'o/r', tag_name: 'v1', name: 'One', prerelease: true, assets: [{ id: 1, name: 'app.aab' }] },
      { id: 2, repository: 'o/r', tag_name: 'v2' },
      { id: 3, repository: 'o/other', tag_name: 'v9' },
    ],
    pushes: [{ repository: 'o/r', ref: 'refs/heads/main', sha: SHA }, { repository: 'o/other', ref: 'refs/heads/main', sha: SHA }],
    dispatches: [{ repository: 'o/r', workflow: 'ci.yml', ref: 'main', inputs: {} }],
    databases: [{ repository: 'o/other', id: 1, language: 'javascript', name: 'javascript-database', commit_oid: SHA, size: 1 }],
  });
  assert.deepEqual(repositoryView(state, 'o/r', { 'tags/v1': SHA }), {
    refs: { 'tags/v1': SHA },
    releases: [
      { tag: 'v1', name: 'One', draft: false, prerelease: true, assets: ['app.aab'] },
      { tag: 'v2', name: '', draft: false, prerelease: false, assets: [] },
    ],
    pushes: [{ ref: 'refs/heads/main', sha: SHA }],
    dispatches: [{ workflow: 'ci.yml', ref: 'main', inputs: {} }],
    runs: [],
    pulls: [],
    sarifs: [],
    databases: [],
  });
});

test('GraphQL: gh pr view, gh pr edit, gh pr list --label and gh release list, by operation name', async () => {
  const { options } = repositories();
  const { state, call } = api({
    pulls: [
      { repository: 'o/r', number: 4, title: 'chore(main): release 1.2.0', body: 'old', labels: ['autorelease: pending'], headRefName: 'release-please--main' },
      { repository: 'o/r', number: 5, state: 'CLOSED', labels: ['autorelease: pending'] },
      { repository: 'o/r', number: 6 },
      { repository: 'o/r', number: 7, state: 'MERGED', title: 'feat: a Merged thing', body: 'see the changelog', labels: ['autorelease: tagged'] },
      { repository: 'o/other', number: 8, title: 'elsewhere' },
    ],
    releases: [
      { id: 1, repository: 'o/r', tag_name: 'v1.0.0' },
      { id: 2, repository: 'o/r', tag_name: 'v1.1.0', name: 'One one', draft: true, prerelease: true },
      { id: 3, repository: 'o/other', tag_name: 'v9' },
    ],
  }, options);
  const graphql = (body) => call('POST', '/graphql', { body });

  const viewed = await graphql({ query: 'query PullRequestByNumber($owner: String!) { x }', variables: { owner: 'o', repo: 'r', pr_number: 4 } });
  const pull = viewed.body.data.repository.pullRequest;
  assert.deepEqual([pull.id, pull.body, pull.state, pull.url, pull.labels.nodes], ['PR_o/r#4', 'old', 'OPEN', 'https://github.com/o/r/pull/4', [{ name: 'autorelease: pending' }]]);
  const bare = (await graphql({ operationName: 'PullRequestByNumber', variables: { owner: 'o', repo: 'r', pr_number: 6 } })).body.data.repository.pullRequest;
  assert.deepEqual([bare.title, bare.body, bare.headRefName, bare.baseRefName, bare.labels.totalCount], ['', '', '', 'main', 0]);
  const missing = await graphql({ operationName: 'PullRequestByNumber', variables: { owner: 'o', repo: 'r', pr_number: 9 } });
  assert.deepEqual([missing.status, missing.body.errors[0].type], [200, 'NOT_FOUND']);

  const updated = await graphql({ query: 'mutation PullRequestUpdate($input: UpdatePullRequestInput!) { x }', variables: { input: { pullRequestId: 'PR_o/r#4', body: 'new', title: 'T' } } });
  assert.deepEqual(updated.body.data, { updatePullRequest: { __typename: 'UpdatePullRequestPayload' } });
  assert.deepEqual([state.pulls[0].body, state.pulls[0].title, state.pulls[0].baseRefName], ['new', 'T', undefined]);
  assert.equal((await graphql({ operationName: 'PullRequestUpdate', variables: { input: { pullRequestId: 'PR_o/r#9' } } })).body.errors[0].type, 'NOT_FOUND');
  assert.equal((await graphql({ operationName: 'PullRequestUpdate' })).body.errors[0].type, 'NOT_FOUND');

  const search = async (searchText) => (await graphql({ operationName: 'PullRequestSearch', variables: { q: searchText, limit: 30 } })).body.data.search.nodes.map((node) => node.number);
  assert.deepEqual(await search('repo:o/r is:pr is:open label:"autorelease: pending"'), [4]);
  assert.deepEqual(await search('repo:o/r is:pr state:closed'), [5, 7], 'a merged pull request is closed too');
  assert.deepEqual(await search('repo:o/r is:merged'), [7]);
  assert.deepEqual(await search('repo:o/r is:pr label:other'), []);
  assert.deepEqual(await search('repo:o/r is:pr'), [4, 5, 6, 7]);
  assert.deepEqual(await search('repo:o/r is:pr -label:"autorelease: pending"'), [6, 7], 'a negated label leaves those out');
  assert.deepEqual(await search('repo:o/r -is:open'), [5, 7]);
  assert.deepEqual(await search('repo:o/r merged'), [7], 'free text in the title, whatever its case');
  assert.deepEqual(await search('repo:o/r changelog'), [7], 'or the body');
  assert.deepEqual(await search('repo:o/r changelog in:title'), []);
  assert.deepEqual(await search('repo:o/r merged in:body'), []);
  assert.deepEqual(await search('repo:o/r "a merged" in:title'), [7]);
  assert.deepEqual(await search('repo:o/r author:me'), [], 'an unknown qualifier is free text');
  assert.deepEqual(await search('repo:o/r feat:'), [7]);
  assert.deepEqual(await search('repo:o/r type:pr sort:created-desc'), [7, 6, 5, 4]);
  assert.deepEqual(await search('repo:o/r sort:updated-asc'), [4, 5, 6, 7]);
  assert.deepEqual(await search('repo:o/other'), [8]);
  assert.deepEqual((await graphql({ operationName: 'PullRequestSearch' })).body.data.search.issueCount, 5, 'no terms, every pull request');
  const page = async (variables) => (await graphql({ operationName: 'PullRequestSearch', variables: { q: 'repo:o/r', ...variables } })).body.data.search;
  const firstPage = await page({ limit: 3 });
  assert.deepEqual([firstPage.issueCount, firstPage.nodes.map((node) => node.number), firstPage.pageInfo], [4, [4, 5, 6], { hasNextPage: true, endCursor: '3' }]);
  const nextPage = await page({ limit: 3, endCursor: '3' });
  assert.deepEqual([nextPage.nodes.map((node) => node.number), nextPage.pageInfo], [[7], { hasNextPage: false, endCursor: '4' }]);
  assert.deepEqual((await page({ first: 1, after: '1' })).nodes.map((node) => node.number), [5]);
  // gh pr list --label as gh sends it (cli/cli v2.105.0, pkg/cmd/pr/list/http.go:53):
  // no operationName, its fragment before the operation.
  const fragmentFirst = await graphql({
    query: 'fragment pr on PullRequest{number,title}\n\t\tquery PullRequestSearch($q: String!, $limit: Int!) { search(query: $q, type: ISSUE, first: $limit) { nodes { ...pr } } }',
    variables: { q: 'repo:o/r is:pr state:open label:"autorelease: pending"', limit: 30 },
  });
  assert.deepEqual(fragmentFirst.body.data.search.nodes.map((node) => node.number), [4]);

  const releaseList = async (variables) => (await graphql({ operationName: 'RepositoryReleaseList', variables: { owner: 'o', name: 'r', ...variables } })).body;
  const releases = (await releaseList({ direction: 'DESC' })).data.repository.releases.nodes;
  assert.deepEqual(releases.map((node) => [node.tagName, node.name, node.isDraft, node.isPrerelease, node.isLatest, node.publishedAt]), [
    ['v1.1.0', 'One one', true, true, false, null],
    ['v1.0.0', '', false, false, true, '2026-01-01T00:00:00Z'],
  ], 'newest first; the latest is the newest published release that is not a pre-release; a draft has no publishedAt');
  assert.deepEqual((await releaseList({ direction: 'ASC' })).data.repository.releases.nodes.map((node) => node.tagName), ['v1.0.0', 'v1.1.0'], 'oldest first, asked for');
  assert.deepEqual((await releaseList({})).data.repository.releases.nodes.map((node) => node.tagName), ['v1.1.0', 'v1.0.0'], 'newest first by default');
  const releasePage = async (variables) => (await graphql({ operationName: 'RepositoryReleaseList', variables: { owner: 'o', name: 'r', ...variables } })).body.data.repository.releases;
  const firstReleases = await releasePage({ perPage: 1 });
  assert.deepEqual([firstReleases.nodes.map((node) => node.tagName), firstReleases.pageInfo], [['v1.1.0'], { hasNextPage: true, endCursor: '1' }]);
  assert.deepEqual((await releasePage({ perPage: 1, endCursor: '1' })).nodes.map((node) => node.tagName), ['v1.0.0']);
  assert.deepEqual((await releasePage({ first: 5, after: '2' })), { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } });
  state.releases.push({ id: 4, repository: 'o/r', tag_name: 'v1.2.0', make_latest: 'false' }, { id: 5, repository: 'o/r', tag_name: 'v1.3.0', created_at: '2026-02-01T00:00:00Z' });
  const latest = (await releaseList({})).data.repository.releases.nodes;
  assert.deepEqual(latest.map((node) => [node.tagName, node.isLatest, node.createdAt]), [
    ['v1.3.0', true, '2026-02-01T00:00:00Z'],
    ['v1.2.0', false, '2026-01-01T00:00:00Z'],
    ['v1.1.0', false, '2026-01-01T00:00:00Z'],
    ['v1.0.0', false, '2026-01-01T00:00:00Z'],
  ]);
  state.releases.pop();
  assert.deepEqual((await releaseList({})).data.repository.releases.nodes.map((node) => node.isLatest), [false, false, true], 'make_latest false passes the latest over to the one before');
  const noRepository = await releaseList({ name: 'missing' });
  assert.deepEqual([noRepository.data.repository, noRepository.errors[0].type], [null, 'NOT_FOUND']);

  assert.equal((await graphql({ operationName: 'RepositoryFindRef' })).handled, false, 'an unknown operation is undeclared');
  assert.equal((await graphql({ query: '{ viewer { login } }' })).handled, false);
  assert.equal((await call('POST', '/graphql', { body: 'not json' })).handled, false);
  assert.equal((await call('POST', '/graphql')).handled, false);
});

test("GraphQL: gh's lookups beside the commands - a pull request's project items, the search types, a release by its tag", async () => {
  const { options } = repositories();
  const { call } = api(
    {
      pulls: [{ repository: 'o/r', number: 4 }],
      releases: [
        { id: 1, repository: 'o/r', tag_name: 'v1.0.0' },
        { id: 2, repository: 'o/r', tag_name: 'v1.1.0', draft: true },
      ],
    },
    options,
  );
  const graphql = async (operation, variables) => (await call('POST', '/graphql', { body: { query: `query ${operation}($x: String) { x }`, variables } })).body;

  // gh pr edit (cli/cli v2.105.0, api/queries_projects_v2.go:176).
  const items = await graphql('PullRequestProjectItems', { owner: 'o', name: 'r', number: 4, endCursor: null });
  assert.deepEqual(items.data.repository.pullRequest.projectItems, { totalCount: 0, nodes: [], pageInfo: { hasNextPage: false, endCursor: null } });
  const noPull = await graphql('PullRequestProjectItems', { owner: 'o', name: 'r', number: 9 });
  assert.deepEqual([noPull.data.repository.pullRequest, noPull.errors[0].type], [null, 'NOT_FOUND']);

  // gh pr list --label (internal/featuredetection/feature_detection.go:468):
  // ISSUE_ADVANCED is there, so gh opts in to the advanced syntax.
  const types = (await graphql('SearchType_enumValues')).data.SearchType.enumValues.map((value) => value.name);
  assert.ok(types.includes('ISSUE') && types.includes('ISSUE_ADVANCED'), types.join(' '));

  // gh release view, upload, edit (pkg/cmd/release/shared/fetch.go:255).
  const byTag = async (tagName, name = 'r') => (await graphql('RepositoryReleaseByTag', { owner: 'o', name, tagName }));
  assert.deepEqual((await byTag('v1.0.0')).data.repository.release, { databaseId: 1, isDraft: false });
  assert.deepEqual((await byTag('v1.1.0')).data.repository.release, { databaseId: 2, isDraft: true });
  assert.deepEqual((await byTag('v9')).data.repository.release, null);
  const noRepository = await byTag('v1.0.0', 'missing');
  assert.deepEqual([noRepository.data.repository, noRepository.errors[0].type], [null, 'NOT_FOUND']);
});

test('graphqlDetail names an undeclared operation and the start of its query, whitespace folded', () => {
  const long = `query RepositoryFindRef($tagName: String!) {\n\trepository { ref(qualifiedName: $tagName) { id } } ${'x'.repeat(400)} }`;
  const detail = graphqlDetail(Buffer.from(JSON.stringify({ query: long })));
  assert.match(detail, /^operation RepositoryFindRef: query RepositoryFindRef\(\$tagName: String!\) \{ repository \{/);
  assert.equal(detail.length, 'operation RepositoryFindRef: '.length + QUERY_EXCERPT);
  assert.equal(graphqlDetail(Buffer.from(JSON.stringify({ query: '{ viewer { login } }' }))), 'operation (unnamed): { viewer { login } }');
  assert.equal(graphqlDetail(Buffer.from('not json')), 'operation (unnamed): ');
});

test('operationName reads the field, else the name in the query text', () => {
  assert.equal(operationName({ operationName: 'A', query: 'query B { x }' }), 'A');
  assert.equal(operationName({ query: '  mutation PullRequestUpdate { x }' }), 'PullRequestUpdate');
  assert.equal(operationName({ query: '{ x }' }), undefined);
  assert.equal(operationName({ query: 'fragment pr on PullRequest{number}\n\t\tquery PullRequestSearch($q: String!) { x }' }), 'PullRequestSearch');
  assert.equal(operationName({ query: '{ search(query: $q) { x } }' }), undefined, 'a field argument named query is no operation');
  assert.equal(operationName({}), undefined);
});

test('anything else is undeclared: other paths, methods and hosts, and a request with no Host header', async () => {
  const { entries, call } = api();
  for (const [method, url, host] of [
    ['GET', '/repos/o/r/issues'],
    ['POST', '/repos/o/r'],
    ['GET', '/repos/o/r/actions/workflows'],
    ['GET', '/repos/o/r/actions/workflows/CI'],
    ['GET', '/app/installations/1/access_tokens'],
    ['GET', '/', 'github.com'],
  ]) {
    assert.equal((await call(method, url, { host })).handled, false, `${method} ${url}`);
  }
  assert.equal((await call('GET', '/repos/o/r/installation', { headers: {} })).handled, false);
  assert.deepEqual(entries, []);
});


test("release-please's pull requests: listed by state, base and head, opened, read, updated and labelled", async () => {
  const { options, dir } = repositories();
  for (const name of ['release-please--main', 'seeded', 'old', 'next', 'other-head']) branch(dir, name);
  const { state, call } = api({
    pulls: [
      { repository: 'o/r', number: 3, title: 'merged', state: 'MERGED', headRefName: 'old', merge_commit_sha: SHA, labels: ['autorelease: tagged'] },
      { repository: 'o/r', number: 2, state: 'CLOSED' },
      { repository: 'o/r', number: 1, headRefName: 'seeded' },
      { repository: 'o/other', number: 7, title: 'elsewhere' },
    ],
  }, options);
  const numbers = async (query) => (await call('GET', `/repos/o/r/pulls${query}`)).body.map((pull) => pull.number);
  assert.deepEqual(await numbers(''), [1], 'open by default, a pull request without a state is open');
  assert.deepEqual(await numbers('?state=all'), [3, 2, 1], 'newest first by default');
  assert.deepEqual(await numbers('?state=all&direction=asc'), [1, 2, 3]);
  assert.deepEqual(await numbers('?state=all&sort=updated'), [1, 2, 3], 'another sort is ascending unless asked');
  assert.deepEqual(await numbers('?state=closed&base=main&sort=updated&direction=desc'), [3, 2]);
  assert.deepEqual(await numbers('?state=closed&base=other'), []);
  assert.deepEqual(await numbers('?state=all&per_page=1&page=2'), [2]);
  assert.equal((await call('GET', '/repos/o/missing/pulls')).status, 404, 'a repository not there');
  const merged = (await call('GET', '/repos/o/r/pulls?state=all&head=o:old')).body;
  assert.deepEqual(merged, [
    {
      number: 3,
      title: 'merged',
      body: '',
      state: 'closed',
      draft: false,
      html_url: 'https://github.com/o/r/pull/3',
      head: { ref: 'old', label: 'o:old' },
      base: { ref: 'main' },
      labels: [{ name: 'autorelease: tagged' }],
      merged_at: '2026-01-01T00:00:00Z',
      merge_commit_sha: SHA,
    },
  ]);
  const bare = (await call('GET', '/repos/o/r/pulls/2')).body;
  assert.deepEqual([bare.title, bare.head, bare.labels, bare.merged_at, bare.merge_commit_sha], ['', { ref: '', label: 'o:' }, [], null, null]);

  const opened = await call('POST', '/repos/o/r/pulls', { body: { title: 'chore(main): release 1.1.0', head: 'o:release-please--main', base: 'main', body: 'notes' } });
  assert.equal(opened.status, 201);
  assert.deepEqual([opened.body.number, opened.body.state, opened.body.head.ref], [4, 'open', 'release-please--main']);
  assert.deepEqual(state.pulls.at(-1), { repository: 'o/r', number: 4, title: 'chore(main): release 1.1.0', body: 'notes', state: 'OPEN', labels: [], headRefName: 'release-please--main', baseRefName: 'main' });
  assert.deepEqual(await numbers('?head=o:release-please--main'), [4]);
  const twice = await call('POST', '/repos/o/r/pulls', { body: { title: 'again', head: 'release-please--main', base: 'main' } });
  assert.deepEqual([twice.status, twice.body.message], [422, 'Validation Failed: A pull request already exists for release-please--main']);
  assert.equal((await call('POST', '/repos/o/r/pulls', { body: { title: 'seeded open', head: 'seeded', base: 'main' } })).status, 422);
  assert.equal((await call('POST', '/repos/o/r/pulls', { body: { title: 'reuses a closed head', head: 'old', base: 'main' } })).body.number, 5);
  for (const body of [{}, { title: 't', base: 'main' }, { title: 't', head: 'o:', base: 'main' }, { title: 't', head: 'x' }]) {
    assert.equal((await call('POST', '/repos/o/r/pulls', { body })).status, 422, JSON.stringify(body));
  }
  const invalid = (field, documentation = 'create-a-pull-request') => ({
    message: 'Validation Failed',
    errors: [{ resource: 'PullRequest', code: 'invalid', field }],
    documentation_url: `https://docs.github.com/rest/pulls/pulls#${documentation}`,
    status: '422',
  });
  const opening = (head, base) => call('POST', '/repos/o/r/pulls', { body: { title: 't', head, base } });
  const noHead = await opening('gone', 'main');
  assert.deepEqual([noHead.status, noHead.body], [422, invalid('head')], 'a head branch that is not there');
  const noBase = await opening('other-head', 'gone');
  assert.deepEqual([noBase.status, noBase.body], [422, invalid('base')], 'a base branch that is not there');
  for (const [head, base] of [['main', 'main'], ['main', 'next']]) {
    const nothing = await opening(head, base);
    assert.deepEqual([nothing.status, nothing.body.errors], [422, [{ resource: 'PullRequest', code: 'custom', message: `No commits between ${base} and ${head}` }]], `${head} onto ${base}`);
  }
  assert.equal((await call('POST', '/repos/o/missing/pulls', { body: { title: 't', head: 'x', base: 'main' } })).status, 404, 'a repository not there');
  assert.equal(state.pulls.length, 6, 'a refused pull request is not recorded');
  branch(options.repository('o', 'other'), 'x');
  assert.equal((await call('POST', '/repos/o/other/pulls', { body: { title: 't', head: 'x', base: 'main' } })).body.number, 8, 'numbered per repository');
  state.pulls.pop();

  assert.equal((await call('GET', '/repos/o/r/pulls/4')).body.body, 'notes');
  assert.equal((await call('GET', '/repos/o/r/pulls/7')).status, 404, 'number 7 is another repository');
  const updated = await call('PATCH', '/repos/o/r/pulls/4', { body: { title: 'chore(main): release 1.2.0', body: 'more', state: 'open', base: 'next' } });
  assert.deepEqual([updated.status, updated.body.title, updated.body.body, updated.body.state, updated.body.base.ref], [200, 'chore(main): release 1.2.0', 'more', 'open', 'next']);
  assert.equal((await call('PATCH', '/repos/o/r/pulls/4', { body: { state: 'closed' } })).body.state, 'closed');
  assert.equal(state.pulls.find((pull) => pull.number === 4).title, 'chore(main): release 1.2.0', 'a field not sent is kept');
  assert.equal((await call('PATCH', '/repos/o/r/pulls/4', { body: { state: 'open' } })).body.state, 'open', 'a closed pull request reopens');
  assert.equal((await call('PATCH', '/repos/o/r/pulls/9', { body: {} })).status, 404);
  assert.equal((await call('PATCH', '/repos/o/missing/pulls/4', { body: {} })).status, 404, 'a repository not there');
  const reopened = await call('PATCH', '/repos/o/r/pulls/3', { body: { state: 'open', title: 'not kept' } });
  assert.deepEqual([reopened.status, reopened.body.errors], [422, [{ resource: 'PullRequest', code: 'custom', field: 'state', message: 'state cannot be changed. The pull request has been merged.' }]], 'a merged pull request never reopens');
  const unknownState = await call('PATCH', '/repos/o/r/pulls/4', { body: { state: 'merged' } });
  assert.deepEqual([unknownState.status, unknownState.body], [422, invalid('state', 'update-a-pull-request')]);
  const noBranch = await call('PATCH', '/repos/o/r/pulls/4', { body: { base: 'gone', title: 'not kept' } });
  assert.deepEqual([noBranch.status, noBranch.body], [422, invalid('base', 'update-a-pull-request')]);
  assert.equal((await call('PATCH', '/repos/o/r/pulls/3', { body: { state: 'closed' } })).body.merged_at, '2026-01-01T00:00:00Z', 'closed again, it stays merged');
  assert.deepEqual(state.pulls.filter((pull) => [3, 4].includes(pull.number)).map((pull) => [pull.title, pull.state]), [['merged', 'MERGED'], ['chore(main): release 1.2.0', 'OPEN']], 'a refused update changes nothing');

  const labelled = await call('POST', '/repos/o/r/issues/4/labels', { body: { labels: ['autorelease: pending', 'autorelease: pending'] } });
  assert.deepEqual([labelled.status, labelled.body], [200, [{ name: 'autorelease: pending' }]]);
  assert.deepEqual((await call('POST', '/repos/o/r/issues/3/labels', { body: { labels: ['x'] } })).body, [{ name: 'autorelease: tagged' }, { name: 'x' }]);
  assert.deepEqual((await call('POST', '/repos/o/r/issues/2/labels', { body: {} })).body, [], 'no labels given, none there');
  assert.equal((await call('POST', '/repos/o/r/issues/9/labels', { body: { labels: ['x'] } })).status, 404);
});

test("release-please reads the repository: tags, a commit's files, a branch, a commit, trees by sha or branch, and blobs", async () => {
  const { options, dir, commit } = repositories();
  const { call } = api({}, options);
  assert.deepEqual((await call('GET', '/repos/o/r/tags')).body, [], 'no tags yet');
  git(dir, 'tag', 'light', commit);
  git(dir, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'tag', '-a', '-m', 'annotated', 'v1.0.0', commit);
  assert.deepEqual((await call('GET', '/repos/o/r/tags?per_page=100')).body, [
    { name: 'light', commit: { sha: commit } },
    { name: 'v1.0.0', commit: { sha: commit } },
  ]);
  assert.equal((await call('GET', '/repos/o/missing/tags')).status, 404);

  assert.deepEqual((await call('GET', `/repos/o/r/commits/${commit}`)).body, { sha: commit, files: [{ filename: 'a.txt' }] });
  const tree = git(dir, 'rev-parse', `${commit}^{tree}`);
  const blob = git(dir, 'rev-parse', `${commit}:a.txt`);
  assert.equal((await call('GET', `/repos/o/r/commits/${tree}`)).status, 404, 'a tree is not a commit');
  assert.equal((await call('GET', `/repos/o/missing/commits/${commit}`)).status, 404);
  assert.equal((await call('GET', '/repos/o/r/commits/main')).handled, false, 'a commit is asked for by its sha');

  assert.deepEqual((await call('GET', '/repos/o/r/branches/main')).body, { name: 'main', commit: { sha: commit }, protected: false });
  assert.equal((await call('GET', '/repos/o/r/branches/gone')).status, 404);
  assert.equal((await call('GET', '/repos/o/missing/branches/main')).status, 404);

  assert.deepEqual((await call('GET', `/repos/o/r/git/commits/${commit}`)).body, { sha: commit, tree: { sha: tree }, parents: [] });
  assert.equal((await call('GET', `/repos/o/r/git/commits/${blob}`)).status, 404);
  assert.equal((await call('GET', `/repos/o/missing/git/commits/${commit}`)).status, 404);

  const entry = { path: 'a.txt', mode: '100644', type: 'blob', sha: blob };
  assert.deepEqual((await call('GET', '/repos/o/r/git/trees/main?recursive=true')).body, { sha: tree, tree: [entry], truncated: false });
  assert.deepEqual((await call('GET', `/repos/o/r/git/trees/${commit}`)).body.tree, [entry]);
  assert.equal((await call('GET', `/repos/o/r/git/trees/${tree}?recursive=1`)).body.sha, tree);
  assert.equal((await call('GET', `/repos/o/r/git/trees/${SHA}`)).status, 404, 'an object that is not there');
  assert.equal((await call('GET', '/repos/o/r/git/trees/gone')).status, 404);
  assert.equal((await call('GET', '/repos/o/missing/git/trees/main')).status, 404);

  assert.deepEqual((await call('GET', `/repos/o/r/git/blobs/${blob}`)).body, { sha: blob, size: 2, encoding: 'base64', content: Buffer.from('a\n').toString('base64') });
  assert.equal((await call('GET', `/repos/o/r/git/blobs/${tree}`)).status, 404);
  assert.equal((await call('GET', `/repos/o/missing/git/blobs/${blob}`)).status, 404);
});

test("release-please writes a release pull request's commit: a tree over a base, the commit, and the branch forced to it", async () => {
  const { options, dir, commit } = repositories();
  const { call } = api({}, options);
  const base = git(dir, 'rev-parse', `${commit}^{tree}`);

  const fresh = await call('POST', '/repos/o/r/git/trees', { body: { tree: [{ path: 'd/b.txt', mode: '100644', type: 'blob', content: 'b\n' }, { path: 'd/c.txt', mode: '100755', type: 'blob', content: 'c\n' }] } });
  assert.equal(fresh.status, 201);
  assert.deepEqual(fresh.body.tree.map((item) => [item.path, item.type]), [['d', 'tree']]);
  assert.equal(git(dir, 'show', `${fresh.body.sha}:d/c.txt`), 'c');
  assert.equal(git(dir, 'ls-tree', `${fresh.body.sha}:d`, 'c.txt').split(' ')[0], '100755');

  const nested = await call('POST', '/repos/o/r/git/commits', { body: { message: 'nested', tree: fresh.body.sha } });
  assert.equal(nested.status, 201);
  const nestedTree = fresh.body.sha;
  const blobA = git(dir, 'rev-parse', `${commit}:a.txt`);
  const changed = await call('POST', '/repos/o/r/git/trees', {
    body: {
      base_tree: nestedTree,
      tree: [
        { path: 'd/b.txt', mode: '100644', type: 'blob', sha: null },
        { path: 'CHANGELOG.md', mode: '100644', type: 'blob', content: '# Changelog\n' },
        { path: 'a.txt', mode: '100644', type: 'blob', sha: blobA },
      ],
    },
  });
  assert.equal(changed.status, 201);
  assert.deepEqual(git(dir, 'ls-tree', '-r', '--name-only', changed.body.sha).split('\n'), ['CHANGELOG.md', 'a.txt', 'd/c.txt']);

  const made = await call('POST', '/repos/o/r/git/commits', { body: { message: 'chore(main): release 1.1.0', tree: changed.body.sha, parents: [commit] } });
  assert.equal(made.status, 201);
  assert.deepEqual([made.body.message, made.body.tree, made.body.parents], ['chore(main): release 1.1.0', { sha: changed.body.sha }, [{ sha: commit }]]);
  assert.equal(git(dir, 'log', '-1', '--format=%s %P', made.body.sha), `chore(main): release 1.1.0 ${commit}`);
  assert.deepEqual((await call('GET', `/repos/o/r/git/commits/${made.body.sha}`)).body.parents, [{ sha: commit }]);

  assert.equal((await call('POST', '/repos/o/r/git/refs', { body: { ref: 'refs/heads/release-please--main', sha: commit } })).status, 201);
  const moved = await call('PATCH', '/repos/o/r/git/refs/heads/release-please--main', { body: { sha: made.body.sha } });
  assert.deepEqual([moved.status, moved.body], [200, { ref: 'refs/heads/release-please--main', object: { sha: made.body.sha, type: 'commit' } }]);
  assert.equal(git(dir, 'rev-parse', 'refs/heads/release-please--main'), made.body.sha);
  const backwards = await call('PATCH', '/repos/o/r/git/refs/heads/release-please--main', { body: { sha: nested.body.sha } });
  assert.deepEqual([backwards.status, backwards.body.message], [422, 'Update is not a fast forward']);
  assert.equal((await call('PATCH', '/repos/o/r/git/refs/heads/release-please--main', { body: { sha: nested.body.sha, force: true } })).status, 200);
  assert.equal(git(dir, 'rev-parse', 'refs/heads/release-please--main'), nested.body.sha);
  assert.match((await call('PATCH', '/repos/o/r/git/refs/heads/release-please--main', { body: { sha: SHA, force: true } })).body.message, /Object does not exist/);
  assert.match((await call('PATCH', '/repos/o/r/git/refs/heads/release-please--main', { body: {} })).body.message, /Invalid request/);
  assert.match((await call('PATCH', '/repos/o/r/git/refs/heads/gone', { body: { sha: commit } })).body.message, /does not exist/);
  assert.equal((await call('PATCH', '/repos/o/missing/git/refs/heads/main', { body: { sha: commit } })).status, 422);

  // octokit sends a ref's slashes as %2F, which GitHub decodes: release-please
  // looks its branch up (404), creates it, then force-moves it (RPA:18463, RPA:18636).
  const encoded = '/repos/o/r/git/ref/heads%2Frelease-please--branches--main';
  assert.equal((await call('GET', encoded)).status, 404);
  assert.equal((await call('POST', '/repos/o/r/git/refs', { body: { ref: 'refs/heads/release-please--branches--main', sha: commit } })).status, 201);
  assert.deepEqual((await call('GET', encoded)).body, { ref: 'refs/heads/release-please--branches--main', object: { sha: commit, type: 'commit' } });
  const forced = await call('PATCH', '/repos/o/r/git/refs/heads%2Frelease-please--branches--main', { body: { sha: nested.body.sha, force: true } });
  assert.deepEqual([forced.status, forced.body.ref], [200, 'refs/heads/release-please--branches--main']);
  assert.equal(git(dir, 'rev-parse', 'refs/heads/release-please--branches--main'), nested.body.sha);
  assert.equal((await call('DELETE', '/repos/o/r/git/refs/heads%2Frelease-please--branches--main')).status, 204);

  for (const body of [
    { base_tree: SHA, tree: [] },
    { base_tree: commit, tree: [] },
    { tree: 'x' },
    { tree: [{ mode: '100644', content: 'x' }] },
    { tree: [{ path: 'x', content: 'x' }] },
    { tree: [{ path: 'x', mode: '100644' }] },
    { tree: [{ path: 'x', mode: '100644', sha: 'short' }] },
  ]) {
    assert.equal((await call('POST', '/repos/o/r/git/trees', { body })).status, 422, JSON.stringify(body));
  }
  const objectsBefore = git(dir, 'count-objects', '-v');
  for (const file of ['../x', 'a/../../x', '/etc/passwd', 'a//b', './x', 'a/.', '.git/config', 'a/.GIT/hooks/x', 7]) {
    const climbing = await call('POST', '/repos/o/r/git/trees', { body: { tree: [{ path: file, mode: '100644', content: 'x' }] } });
    assert.deepEqual([climbing.status, climbing.body.message], [422, 'tree.path contains a malformed path component'], String(file));
  }
  assert.equal(git(dir, 'count-objects', '-v'), objectsBefore, 'a refused tree writes no object');
  // content is a file's: a subdirectory or a submodule names its object by sha.
  for (const entry of [{ path: 'x', mode: 'bogus', content: 'x' }, { path: 'x', mode: '40000', content: 'x' }, { path: 'x', mode: '040000', content: 'x' }, { path: 'x', mode: '160000', content: 'x' }, null, 'x']) {
    const refused = await call('POST', '/repos/o/r/git/trees', { body: { tree: [entry] } });
    assert.deepEqual([refused.status, refused.body.message], [422, 'Validation Failed: a tree entry or the base tree is not valid'], JSON.stringify(entry));
  }
  // A name git cannot hold makes a tree git refuses.
  const malformed = await call('POST', '/repos/o/r/git/trees', { body: { tree: [{ path: 'a\u0000b', mode: '100644', content: 'x' }] } });
  assert.deepEqual([malformed.status, malformed.body.message], [422, 'Validation Failed: malformed tree']);
  assert.equal((await call('POST', '/repos/o/r/git/trees', { body: {} })).status, 201, 'an empty tree');
  assert.equal((await call('POST', '/repos/o/missing/git/trees', { body: { tree: [] } })).status, 404);

  for (const body of [{ tree: base }, { message: 'm' }, { message: 'm', tree: base, parents: 'x' }, { message: 'm', tree: base, parents: ['short'] }]) {
    assert.equal((await call('POST', '/repos/o/r/git/commits', { body })).status, 422, JSON.stringify(body));
  }
  assert.match((await call('POST', '/repos/o/r/git/commits', { body: { message: 'm', tree: SHA } })).body.message, /^Validation Failed: /);
  assert.equal((await call('POST', '/repos/o/missing/git/commits', { body: { message: 'm', tree: base } })).status, 404);
});

test("release-please's GraphQL: releases with their tags' commits, and a branch's history a page at a time", async () => {
  const { options, dir, commit } = repositories();
  git(dir, 'tag', 'v1.0.0', commit);
  const { call } = api(
    {
      releases: [
        { id: 1, repository: 'o/r', tag_name: 'v1.0.0', name: 'v1.0.0', body: 'notes' },
        { id: 2, repository: 'o/r', tag_name: 'v2.0.0', draft: true },
        { id: 3, repository: 'o/missing', tag_name: 'v1.0.0' },
      ],
    },
    options,
  );
  const graphql = async (query, variables) => (await call('POST', '/graphql', { body: { query, variables } })).body.data;
  const releases = await graphql('query releases($owner: String!) { x }', { owner: 'o', repo: 'r', num: 25 });
  assert.deepEqual(releases.repository.releases, {
    nodes: [
      { name: '', tag: { name: 'v2.0.0' }, tagCommit: null, url: `https://github.com/o/r/releases/tag/${untaggedName({ repository: 'o/r', id: 2 })}`, description: '', isDraft: true },
      { name: 'v1.0.0', tag: { name: 'v1.0.0' }, tagCommit: { oid: commit }, url: 'https://github.com/o/r/releases/tag/v1.0.0', description: 'notes', isDraft: false },
    ],
    pageInfo: { hasNextPage: false, endCursor: '2' },
  });
  const firstRelease = (await graphql('query releases { x }', { owner: 'o', repo: 'r', num: 1 })).repository.releases;
  assert.deepEqual([firstRelease.nodes.map((node) => node.tag.name), firstRelease.pageInfo], [['v2.0.0'], { hasNextPage: true, endCursor: '1' }]);
  assert.deepEqual((await graphql('query releases { x }', { owner: 'o', repo: 'r', num: 1, cursor: '1' })).repository.releases.nodes.map((node) => node.tag.name), ['v1.0.0']);
  const missing = (await call('POST', '/graphql', { body: { query: 'query releases { x }', variables: { owner: 'o', repo: 'missing' } } })).body;
  assert.deepEqual([missing.data.repository, missing.errors[0].type, missing.errors[0].message], [null, 'NOT_FOUND', "Could not resolve to a Repository with the name 'o/missing'."], 'a repository that is not there');

  const work = path.join(scratch, `history-${made}`);
  execFileSync('git', ['clone', '-q', dir, work]);
  for (const message of ['feat: two', 'fix: three\n\nwith a body']) git(work, 'commit', '-q', '--allow-empty', '-m', message);
  execFileSync('git', ['-C', work, 'push', '-q', 'origin', 'main']);

  const since = 'query pullRequestsSince($owner: String!) { x }';
  const first = (await graphql(since, { owner: 'o', repo: 'r', num: 2, targetBranch: 'main' })).repository.ref.target.history;
  assert.deepEqual(first.nodes.map((node) => node.message), ['fix: three\n\nwith a body\n', 'feat: two\n']);
  assert.deepEqual(first.nodes[0].author, { name: 'test', email: 'test@example.invalid', user: null });
  assert.deepEqual(first.nodes[0].associatedPullRequests, { nodes: [] });
  assert.deepEqual(first.pageInfo, { hasNextPage: true, endCursor: '2' });
  const second = (await graphql(since, { owner: 'o', repo: 'r', num: 2, targetBranch: 'refs/heads/main', cursor: '2' })).repository.ref.target.history;
  assert.deepEqual([second.nodes.map((node) => node.sha), second.pageInfo], [[commit], { hasNextPage: false, endCursor: '3' }]);
  assert.equal((await graphql(since, { owner: 'o', repo: 'r', num: 100, targetBranch: 'main' })).repository.ref.target.history.nodes.length, 3);
  for (const num of [undefined, 0, 1.5, 101, '2']) {
    const refused = await call('POST', '/graphql', { body: { query: since, variables: { owner: 'o', repo: 'r', num, targetBranch: 'main' } } });
    assert.deepEqual([refused.status, refused.body.data], [200, undefined], `num ${num}`);
    assert.match(refused.body.errors[0].message, /^Variable \$num of type Int! was provided invalid value .*: a whole number from 1 to 100$/);
  }
  const failing = api({}, { repository: options.repository, git: async (dir, args) => (args[0] === 'log' ? { code: 128, stdout: Buffer.alloc(0), stderr: 'bad object' } : options.git(dir, args)) });
  await assert.rejects(failing.call('POST', '/graphql', { body: { query: since, variables: { owner: 'o', repo: 'r', num: 2, targetBranch: 'main' } } }), /git log exited 128: bad object/);
  assert.deepEqual(await graphql(since, { owner: 'o', repo: 'r', targetBranch: 'gone' }), { repository: { ref: null } });
  assert.deepEqual(await graphql(since, { owner: 'o', repo: 'r' }), { repository: { ref: null } });
  assert.deepEqual(await graphql(since, { owner: 'o', repo: 'missing', targetBranch: 'main' }), { repository: null });
});

test('treeBytes orders a tree as git does, a subtree by its name with a slash', () => {
  const sha = 'b'.repeat(40);
  const names = (bytes) => [...bytes.toString('latin1').matchAll(/\d+ ([^\0]+)\0/g)].map((match) => match[1]);
  assert.deepEqual(names(treeBytes([{ name: 'a.b', mode: '100644', sha }, { name: 'a', mode: '40000', sha }, { name: 'a-', mode: '100644', sha }])), ['a-', 'a.b', 'a']);
  assert.equal(treeBytes([]).length, 0);
});

test('refName decodes the %2F octokit sends, and keeps a segment that is not valid percent-encoding', () => {
  assert.equal(refName('heads%2Frelease-please--branches--main'), 'refs/heads/release-please--branches--main');
  assert.equal(refName('tags/v1'), 'refs/tags/v1');
  assert.equal(refName('heads/%E0%A4%A'), 'refs/heads/%E0%A4%A');
});

test('codeql-action init reads the repository properties and feature flags: none of either', async () => {
  const { options } = repositories();
  const { call } = api({}, options);
  assert.deepEqual((await call('GET', '/repos/o/r/properties/values')).body, []);
  assert.deepEqual((await call('GET', '/repos/o/r/code-scanning/codeql-action/features?features=a,b')).body, {});
  assert.equal((await call('GET', '/repos/o/missing/properties/values')).status, 404);
  assert.equal((await call('GET', '/repos/o/missing/code-scanning/codeql-action/features')).status, 404);
});

test('hasCredentials takes a Bearer or token scheme with a value, or Basic with a password, and nothing else', () => {
  const basic = (pair) => `Basic ${Buffer.from(pair).toString('base64')}`;
  for (const header of ['token integration-fake-token', 'Bearer ghs_fake-installation-token', 'bearer eyJ.jwt', basic('x-access-token:integration-fake-token'), `basic ${Buffer.from('u:p').toString('base64')}`]) {
    assert.equal(hasCredentials(header), true, header);
  }
  for (const header of [undefined, '', 'token', 'token ', 'Bearer  ', basic('x-access-token:'), basic('no-colon'), 'Digest abc', ['token x']]) {
    assert.equal(hasCredentials(header), false, String(header));
  }
});

test('a write without credentials is GitHub\'s 401, logged as denied, and changes nothing; a read needs none; an undeclared write stays undeclared', async () => {
  const { options, dir, commit } = repositories();
  const { state, entries, call } = api({ releases: [{ id: 1, repository: 'o/r', tag_name: 'v1', assets: [] }] }, options);
  const anonymous = (host = 'api.github.com') => ({ host, headers: { host } });
  const refused = [
    ['POST', '/repos/o/r/git/refs', { ref: 'refs/tags/anonymous', sha: commit }],
    ['PATCH', '/repos/o/r/git/refs/heads/main', { sha: commit, force: true }],
    ['DELETE', '/repos/o/r/git/refs/heads%2Fmain'],
    ['POST', '/repos/o/r/releases', { tag_name: 'v2' }],
    ['PUT', '/repos/o/r/code-scanning/analysis/status', {}],
    ['POST', '/graphql', { operationName: 'SearchType_enumValues' }],
    ['POST', '/app/installations/1/access_tokens'],
  ];
  for (const [method, url, body] of refused) {
    const answer = await call(method, url, { ...anonymous(), body });
    assert.deepEqual([answer.status, answer.body], [401, REQUIRES_AUTHENTICATION], `${method} ${url}`);
    assert.deepEqual(entries.at(-1), { service: 'github', host: 'api.github.com', method, path: url, status: 401, outcome: 'denied' });
  }
  const upload = await call('POST', '/repos/o/r/releases/1/assets?name=a.bin', { ...anonymous('uploads.github.com'), body: 'bytes' });
  assert.equal(upload.status, 401);
  assert.equal(entries.at(-1).host, 'uploads.github.com');
  const emptyHeader = await call('POST', '/repos/o/r/git/refs', { headers: { host: 'api.github.com', authorization: '' }, body: { ref: 'refs/tags/anonymous', sha: commit } });
  assert.equal(emptyHeader.status, 401, 'an empty Authorization header carries no token');
  assert.throws(() => git(dir, 'rev-parse', '--verify', '--quiet', 'refs/tags/anonymous'), 'no ref was made');
  assert.equal(git(dir, 'rev-parse', 'refs/heads/main'), commit, 'the default branch is still there');
  assert.deepEqual([state.releases.length, state.releases[0].assets], [1, []], 'no release or asset was made');

  assert.equal((await call('GET', '/repos/o/r', anonymous())).status, 200, 'a public repository reads without credentials');
  assert.equal((await call('GET', '/repos/o/r/git/ref/heads/main', anonymous())).status, 200);
  assert.equal((await call('POST', '/repos/o/r/issues', anonymous())).handled, false, 'an undeclared write is undeclared, not refused');
  for (const authorization of ['Bearer ghs_fake-installation-token', `Basic ${Buffer.from('x-access-token:t').toString('base64')}`]) {
    const made = await call('POST', '/repos/o/r/git/refs', { headers: { host: 'api.github.com', authorization }, body: { ref: `refs/tags/${authorization.split(' ')[0]}`, sha: commit } });
    assert.equal(made.status, 201, authorization);
  }
});

test('refs: a body field of the wrong type, a ref without two slashes, a NUL byte, the default branch and a force that is not true are refused; an annotated tag is a tag', async () => {
  const { options, dir, commit } = repositories();
  const { call } = api({}, options);
  for (const body of [{ ref: 5, sha: commit }, { ref: null, sha: commit }, { ref: 'refs/tags/v1', sha: 5 }, { ref: 'refs/foo', sha: commit }, { ref: 'refs/heads/a\u0000b', sha: commit }]) {
    const answer = await call('POST', '/repos/o/r/git/refs', { body });
    assert.deepEqual([answer.status, answer.body.message], [422, 'Invalid request'], JSON.stringify(body));
  }
  assert.equal((await call('GET', '/repos/o/r/git/ref/heads%2Fa%00b')).status, 404);
  assert.equal((await call('DELETE', '/repos/o/r/git/refs/heads%2Fa%00b')).status, 422);
  assert.equal((await call('PATCH', '/repos/o/r/git/refs/heads%2Fa%00b', { body: { sha: commit } })).status, 422);
  assert.match((await call('POST', '/repos/o/r/git/commits', { body: { message: 'a\u0000b', tree: git(dir, 'rev-parse', `${commit}^{tree}`) } })).body.message, /^Validation Failed: /);

  const kept = await call('DELETE', '/repos/o/r/git/refs/heads%2Fmain');
  assert.deepEqual([kept.status, kept.body.message], [422, 'Cannot delete the default branch']);
  assert.equal(git(dir, 'rev-parse', 'refs/heads/main'), commit);

  git(dir, 'update-ref', 'refs/heads/topic', commit);
  const second = git(dir, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit-tree', `${commit}^{tree}`, '-m', 'unrelated');
  const notForced = await call('PATCH', '/repos/o/r/git/refs/heads/topic', { body: { sha: second, force: 'false' } });
  assert.deepEqual([notForced.status, notForced.body.message], [422, 'Update is not a fast forward'], 'only force: true forces');
  const forced = await call('PATCH', '/repos/o/r/git/refs/heads/topic', { body: { sha: second, force: true } });
  assert.deepEqual(forced.body, { ref: 'refs/heads/topic', object: { sha: second, type: 'commit' } });

  git(dir, '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'tag', '-a', '-m', 'annotated', 'v1', commit);
  const tagObject = git(dir, 'rev-parse', 'refs/tags/v1');
  assert.deepEqual((await call('GET', '/repos/o/r/git/ref/tags/v1')).body, { ref: 'refs/tags/v1', object: { sha: tagObject, type: 'tag' } });
  assert.deepEqual((await call('POST', '/repos/o/r/git/refs', { body: { ref: 'refs/tags/v1-copy', sha: tagObject } })).body.object, { sha: tagObject, type: 'tag' });
});

test('branches and trees by a name with %2F or a tag name; a merge commit lists its first-parent diff; a path with a tab is whole', async () => {
  const { options, dir, commit } = repositories();
  const { call } = api({}, options);
  git(dir, 'update-ref', 'refs/heads/release/1.x', commit);
  git(dir, 'tag', 'v1', commit);
  const tree = git(dir, 'rev-parse', `${commit}^{tree}`);
  assert.deepEqual((await call('GET', '/repos/o/r/branches/release%2F1.x')).body, { name: 'release/1.x', commit: { sha: commit }, protected: false });
  assert.equal((await call('GET', '/repos/o/r/git/trees/release%2F1.x')).body.sha, tree);
  assert.equal((await call('GET', '/repos/o/r/git/trees/v1')).body.sha, tree, 'a tag name');
  assert.equal((await call('GET', '/repos/o/r/branches/%E0%A4')).status, 404, 'escapes that are not UTF-8 name no branch');

  // A side branch adding b.txt, merged into a main that added c.txt: the merge touched b.txt only.
  const identity = ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid'];
  const blob = (text) => execFileSync('git', ['-C', dir, 'hash-object', '-w', '--stdin'], { input: text, encoding: 'utf8' }).trim();
  const treeOf = (files) => execFileSync('git', ['-C', dir, 'mktree'], { input: files.map(([name, sha]) => `100644 blob ${sha}\t${name}\n`).join(''), encoding: 'utf8' }).trim();
  const a = git(dir, 'rev-parse', `${commit}:a.txt`);
  const [b, c] = [blob('b\n'), blob('c\n')];
  const side = git(dir, ...identity, 'commit-tree', treeOf([['a.txt', a], ['b.txt', b]]), '-p', commit, '-m', 'side');
  const main = git(dir, ...identity, 'commit-tree', treeOf([['a.txt', a], ['c.txt', c]]), '-p', commit, '-m', 'main');
  const merge = git(dir, ...identity, 'commit-tree', treeOf([['a.txt', a], ['b.txt', b], ['c.txt', c]]), '-p', main, '-p', side, '-m', 'merge');
  assert.deepEqual((await call('GET', `/repos/o/r/commits/${merge}`)).body, { sha: merge, files: [{ filename: 'b.txt' }] });

  const tabbed = treeOf([['a\tb.txt', a]]);
  assert.deepEqual((await call('GET', `/repos/o/r/git/trees/${tabbed}`)).body.tree, [{ path: 'a\tb.txt', mode: '100644', type: 'blob', sha: a }]);
});

test("a tree's shas must name objects of their mode's type; a subdirectory's mode is 040000; a file and a directory replace each other", async () => {
  const { options, dir, commit } = repositories();
  const { call } = api({}, options);
  const base = git(dir, 'rev-parse', `${commit}^{tree}`);
  const blob = git(dir, 'rev-parse', `${commit}:a.txt`);
  for (const [entry, type] of [
    [{ path: 'x', mode: '100644', sha: SHA }, 'blob'],
    [{ path: 'x', mode: '100755', sha: base }, 'blob'],
    [{ path: 'x', mode: '120000', sha: commit }, 'blob'],
    [{ path: 'x', mode: '040000', sha: blob }, 'tree'],
  ]) {
    const refused = await call('POST', '/repos/o/r/git/trees', { body: { tree: [entry] } });
    assert.deepEqual([refused.status, refused.body.message], [422, `Validation Failed: tree.sha ${entry.sha} is not a valid ${type}`], JSON.stringify(entry));
  }
  const listing = async (body) => {
    const made = await call('POST', '/repos/o/r/git/trees', { body });
    assert.equal(made.status, 201, JSON.stringify(body));
    return git(dir, 'ls-tree', '-r', made.body.sha);
  };
  assert.equal(await listing({ tree: [{ path: 'sub', mode: '040000', sha: base }, { path: 'mod', mode: '160000', sha: SHA }] }), `160000 commit ${SHA}\tmod\n100644 blob ${blob}\tsub/a.txt`);
  const b = execFileSync('git', ['-C', dir, 'hash-object', '--stdin'], { input: 'b\n', encoding: 'utf8' }).trim();
  assert.equal(await listing({ base_tree: base, tree: [{ path: 'a.txt/b', mode: '100644', content: 'b\n' }] }), `100644 blob ${b}\ta.txt/b`, 'a file becomes a directory');
  const nested = (await call('POST', '/repos/o/r/git/trees', { body: { tree: [{ path: 'd/c.txt', mode: '100644', sha: blob }, { path: 'd/e.txt', mode: '100644', sha: blob }, { path: 'f', mode: '100644', sha: blob }] } })).body.sha;
  assert.equal(await listing({ base_tree: nested, tree: [{ path: 'd', mode: '100644', sha: blob }] }), `100644 blob ${blob}\td\n100644 blob ${blob}\tf`, 'a directory becomes a file');
  assert.equal(await listing({ base_tree: nested, tree: [{ path: 'd', mode: '100644', sha: null }] }), `100644 blob ${blob}\tf`, 'a directory deleted whole');
});

test('tokenOf reads the token of every scheme; allows holds a write to its scope, any one of a list, or none', () => {
  assert.equal(tokenOf('token abc'), 'abc');
  assert.equal(tokenOf('Bearer abc'), 'abc');
  assert.equal(tokenOf(`basic ${Buffer.from('x-access-token:abc').toString('base64')}`), 'abc');
  assert.equal(tokenOf(`basic ${Buffer.from('nocolon').toString('base64')}`), null);
  assert.equal(tokenOf(undefined), null);
  assert.equal(allows(null, 'contents'), true);
  assert.equal(allows({}, null), true);
  assert.equal(allows({ contents: 'read' }, 'contents'), false);
  assert.equal(allows({ 'pull-requests': 'write' }, ['issues', 'pull-requests']), true);
  assert.equal(graphqlScope({ query: 'mutation PullRequestUpdate($input: X!) { a }' }), 'pull-requests');
  assert.equal(graphqlScope({ query: 'query PullRequestByNumber { a }' }), null);
  assert.equal(new Forbidden('job', ['issues', 'pull-requests']).message, 'job has no issues or pull-requests: write');
});

test('createAuthority judges the GITHUB_TOKEN by its job, an installation token by what it was issued, and no other token', async () => {
  const request = (token) => ({ headers: { authorization: `token ${token}` } });
  assert.equal(await createAuthority().judge(request(GITHUB_TOKEN)), null, 'without jobOf the GITHUB_TOKEN is not judged');
  const authority = createAuthority({ jobOf: async () => ({ who: 'caller/x', permissions: {} }), app: { permissions: { contents: 'write', issues: 'read' } } });
  assert.deepEqual(await authority.judge(request(GITHUB_TOKEN)), { who: 'caller/x', permissions: {} });
  assert.equal(await authority.judge(request('a-personal-token')), null);
  assert.deepEqual(authority.issue(undefined), { token: INSTALLATION_TOKEN, permissions: { contents: 'write', issues: 'read' } });
  assert.deepEqual(authority.issue({ contents: 'read' }), { token: `${INSTALLATION_TOKEN}-2`, permissions: { contents: 'read' } });
  for (const asked of [{ issues: 'write' }, { actions: 'read' }, { contents: 'admin' }]) {
    assert.match(authority.issue(asked).refused, /not granted to this installation/, JSON.stringify(asked));
  }
  assert.deepEqual(await authority.judge(request(`${INSTALLATION_TOKEN}-2`)), { who: 'the App installation token', permissions: { contents: 'read' } });
  assert.deepEqual(createAuthority().issue({}), { token: INSTALLATION_TOKEN, permissions: null }, 'an App with no permissions seeded has every one');
});

test('a write the token may not make is GitHub 403, logged forbidden with its job, and changes nothing; one it may is logged with its job', async () => {
  const { options, dir, commit } = repositories();
  let permissions = { contents: 'read', 'pull-requests': 'write' };
  const authority = createAuthority({ jobOf: async () => ({ who: 'caller/Release/Release', permissions }), app: { permissions: { contents: 'write' } } });
  const { state, entries, call } = api({ pulls: [{ repository: 'o/r', number: 1, title: 't', labels: [], state: 'OPEN' }] }, { ...options, authority });
  const refused = await call('POST', '/repos/o/r/releases', { body: { tag_name: 'v1' } });
  assert.deepEqual([refused.status, refused.body], [403, NOT_ACCESSIBLE]);
  assert.deepEqual(state.releases, []);
  assert.deepEqual(
    { ...entries.at(-1) },
    { service: 'github', host: 'api.github.com', method: 'POST', path: '/repos/o/r/releases', status: 403, outcome: 'forbidden', job: 'caller/Release/Release', detail: 'caller/Release/Release has no contents: write' },
  );
  assert.equal((await call('POST', '/repos/o/r/git/refs', { body: { ref: 'refs/tags/v1', sha: commit } })).status, 403);
  assert.throws(() => git(dir, 'rev-parse', '--verify', '-q', 'refs/tags/v1'));
  assert.equal((await call('POST', '/repos/o/r/issues/1/labels', { body: { labels: ['a'] } })).status, 200, 'pull-requests: write labels a pull request');
  assert.equal(entries.at(-1).job, 'caller/Release/Release');
  const mutation = { query: 'mutation PullRequestUpdate($input: UpdatePullRequestInput!) { updatePullRequest(input: $input) { __typename } }', variables: { input: { pullRequestId: 'none' } } };
  assert.equal((await call('POST', '/graphql', { body: mutation })).status, 200);
  permissions = {};
  assert.equal((await call('POST', '/graphql', { body: mutation })).status, 403);
  assert.equal((await call('POST', '/graphql', { body: { query: 'query PullRequestByNumber { a }', variables: { owner: 'o', repo: 'r', pr_number: 1 } } })).status, 200, 'a query needs no write');
  assert.equal((await call('POST', '/repos/o/r/actions/runs/1/cancel')).status, 403);
  assert.equal((await call('GET', '/repos/o/r/git/ref/heads/main')).status, 200, 'a read is not judged');
  assert.equal(entries.at(-1).job, undefined);
  // The App's token, narrowed by its request, then judged by what it got.
  const narrowed = await call('POST', '/app/installations/1/access_tokens', { body: { permissions: { contents: 'read' } } });
  assert.deepEqual([narrowed.status, narrowed.body.permissions], [201, { contents: 'read' }]);
  const tooWide = await call('POST', '/app/installations/1/access_tokens', { body: { permissions: { actions: 'write' } } });
  assert.equal(tooWide.status, 422);
  const app = { host: 'api.github.com:443', authorization: `token ${narrowed.body.token}` };
  assert.equal((await call('POST', '/repos/o/r/releases', { body: { tag_name: 'v1' }, headers: app })).status, 403);
  const full = await call('POST', '/app/installations/1/access_tokens', { body: {} });
  assert.deepEqual(full.body.permissions, { contents: 'write' });
  assert.equal((await call('POST', '/repos/o/r/releases', { body: { tag_name: 'v1' }, headers: { ...app, authorization: `token ${full.body.token}` } })).status, 201);
});

test('workflowChange: the first workflow file a commit adds or changes against the tip, every one with no tip, then one it removes against the old value or in a commit no ref holds; none it merely lacks, and none for what is not a commit; git failing throws', async () => {
  const { options, dir, commit } = repositories({ '.github/workflows/ci.yml': 'on: push\n', 'b.txt': 'b\n' });
  const run = options.git;
  assert.equal(await workflowChange(run, dir, commit, commit), null, 'the tip itself');
  assert.equal(await workflowChange(run, dir, commit, null), '.github/workflows/ci.yml', 'no tip: every workflow the commit holds');
  const plain = branch(dir, 'plain', { 'b.txt': 'changed\n' });
  assert.equal(await workflowChange(run, dir, plain, commit), null, 'a change outside .github/workflows/');
  const added = branch(dir, 'added', { '.github/workflows/cd.yml': 'on: push\n' });
  assert.equal(await workflowChange(run, dir, added, commit), '.github/workflows/cd.yml');
  assert.equal(await workflowChange(run, dir, commit, added), null, 'a workflow the commit lacks brings nothing');
  const changed = branch(dir, 'changed', { '.github/workflows/ci.yml': 'on: pull_request\n' });
  assert.equal(await workflowChange(run, dir, 'refs/heads/changed', commit), '.github/workflows/ci.yml', 'a ref name peels to its commit');
  assert.equal(await workflowChange(run, dir, changed, commit), '.github/workflows/ci.yml');
  const removed = branch(dir, 'removed', { '.github/workflows/ci.yml': null });
  assert.equal(await workflowChange(run, dir, removed, commit), null, 'a new ref at a commit another ref holds: its removal is no change against the tip');
  assert.equal(await workflowChange(run, dir, removed, commit, { old: commit }), '.github/workflows/ci.yml', 'a ref moved from a commit with the workflow to one without it');
  assert.equal(await workflowChange(run, dir, commit, commit, { old: removed }), null, 'a ref moved back to the tip removes nothing');
  assert.equal(
    await workflowChange(run, dir, removed, commit, { moved: ['refs/heads/removed'] }),
    '.github/workflows/ci.yml',
    'a commit the push brings that removes a workflow, its own ref excluded',
  );
  assert.equal(await workflowChange(run, dir, removed, commit, { moved: ['refs/heads/removed'], held: [removed] }), null, 'a commit the repository held before brings nothing');
  const tree = git(dir, 'rev-parse', `${commit}^{tree}`);
  for (const target of [tree, SHA]) assert.equal(await workflowChange(run, dir, target, commit), null, `${target} is not a commit`);
  const failing = async (cwd, args) => (args[0] === 'rev-parse' ? run(cwd, args) : { code: 2, stdout: Buffer.alloc(0), stderr: 'broke' });
  await assert.rejects(workflowChange(failing, dir, added, commit), /git diff exited 2: broke/);
  await assert.rejects(workflowChange(failing, dir, added, null), /git ls-tree exited 2: broke/);
  assert.equal(workflowRefusal('.github/workflows/x.yml'), 'refusing to allow a GitHub App to create or update workflow `.github/workflows/x.yml` without `workflows` permission');
});

test("the workflows rule: a judged token without workflows: write may not make or move a ref, or a release's tag, to a commit whose workflows differ from the default branch's tip, or remove one", async () => {
  const { options, dir, commit: old } = repositories({ '.github/workflows/ci.yml': 'on: push\n' });
  // main moves on with a workflow change: the old commit's workflows now differ from the tip.
  const tip = branch(dir, 'main', { '.github/workflows/ci.yml': 'on: pull_request\n' });
  let permissions = { contents: 'write' };
  const authority = createAuthority({ jobOf: async () => ({ who: 'caller/Prepare', permissions }) });
  const { state, entries, call } = api({}, { ...options, authority });
  const tagOf = (name) => {
    try {
      return git(dir, 'rev-parse', '--verify', '--quiet', `refs/${name}`);
    } catch {
      return null;
    }
  };
  const detail = 'caller/Prepare: refusing to allow a GitHub App to create or update workflow `.github/workflows/ci.yml` without `workflows` permission';
  const forbidden = async (method, target, body, what) => {
    const answered = await call(method, target, { body });
    assert.deepEqual([answered.status, answered.body], [403, NOT_ACCESSIBLE], what);
    assert.deepEqual([entries.at(-1).outcome, entries.at(-1).job, entries.at(-1).detail], ['forbidden', 'caller/Prepare', detail], what);
  };
  await forbidden('POST', '/repos/o/r/git/refs', { ref: 'refs/tags/v1-build.1', sha: old }, 'a tag the refs API makes');
  assert.equal(tagOf('tags/v1-build.1'), null, 'and nothing made');
  await forbidden('POST', '/repos/o/r/releases', { tag_name: 'v1', target_commitish: old }, 'a release that makes its tag');
  assert.deepEqual([state.releases, tagOf('tags/v1')], [[], null]);
  const draft = await call('POST', '/repos/o/r/releases', { body: { tag_name: 'v2', draft: true, target_commitish: old } });
  assert.equal(draft.status, 201, 'a draft makes no tag');
  await forbidden('PATCH', `/repos/o/r/releases/${draft.body.id}`, { draft: false }, 'publishing a draft makes its tag');
  assert.deepEqual([state.releases[0].draft, tagOf('tags/v2')], [true, null]);
  assert.equal((await call('POST', '/repos/o/r/git/refs', { body: { ref: 'refs/heads/topic', sha: tip } })).status, 201, 'a ref at the tip itself');
  await forbidden('PATCH', '/repos/o/r/git/refs/heads/topic', { sha: old, force: true }, 'a ref moved to the older commit');
  assert.equal(tagOf('heads/topic'), tip);
  // A removal is a workflow change too: of a ref moved off a commit that holds
  // the workflow, and of a commit no ref holds yet.
  const removed = branch(dir, 'removed', { '.github/workflows/ci.yml': null });
  await forbidden('PATCH', '/repos/o/r/git/refs/heads/topic', { sha: removed }, 'a ref moved to a commit that removes the workflow');
  assert.equal(tagOf('heads/topic'), tip);
  const loose = await call('POST', '/repos/o/r/git/commits', { body: { message: 'loose', tree: git(dir, 'rev-parse', `${removed}^{tree}`), parents: [tip] } });
  await forbidden('POST', '/repos/o/r/git/refs', { ref: 'refs/heads/loose', sha: loose.body.sha }, 'a new ref at a commit no ref holds that removes the workflow');
  assert.equal(tagOf('heads/loose'), null);
  assert.equal((await call('POST', '/repos/o/r/git/refs', { body: { ref: 'refs/heads/copy', sha: removed } })).status, 201, 'a new ref at a commit another ref holds');
  assert.equal((await call('POST', '/repos/o/r/git/refs', { body: { ref: 'refs/tags/v3', sha: SHA } })).status, 422, 'an object not there is still a 422');
  // A tag that is there is made by no one: the release on a reserved tag is created (reserve-tag.sh's design).
  git(dir, 'tag', 'v1', old);
  assert.equal((await call('POST', '/repos/o/r/releases', { body: { tag_name: 'v1', target_commitish: old } })).status, 201);
  // A token with workflows: write may; so may one not judged.
  permissions = { contents: 'write', workflows: 'write' };
  assert.equal((await call('PATCH', `/repos/o/r/releases/${draft.body.id}`, { body: { draft: false } })).status, 200);
  assert.equal(tagOf('tags/v2'), old);
  const unjudged = api({}, options);
  assert.equal((await unjudged.call('POST', '/repos/o/r/git/refs', { body: { ref: 'refs/tags/v4', sha: old } })).status, 201);
});

test('the Forbidden of a rule names its own detail; of a scope, the scope the token lacks', () => {
  assert.equal(new Forbidden('a job', ['issues', 'pull-requests']).message, 'a job has no issues or pull-requests: write');
  assert.equal(new Forbidden('a job', 'workflows', 'a job: refused').message, 'a job: refused');
});
