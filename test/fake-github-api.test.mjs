// scripts/integration/fake-github-api.mjs: the REST and GraphQL API of the
// fake GitHub, answered from in-memory state.
//
// Every route is driven in-process through the handler, against real bare
// repositories and the real git, with the state asserted after each call: git
// refs, kept in the repository (a missing ref is a 404, which reserve-tag.sh
// relies on; creating an existing ref, or a tag git already holds, is a 422),
// a release's tag made when the repository lacks it, the editable fields of a
// release, an asset with a duplicate name or none (422), a malformed tag
// escape (400), repositoryView, releases and
// their assets (upload on uploads.github.com, download, the --clobber delete),
// workflow runs, reruns, cancels, workflow lookups and dispatches, gh's
// GraphQL operations for pull requests and the release list (an unknown
// operation is undeclared), the App installation token, SARIF uploads, the two
// routes actions/checkout asks, and every route a 404 reaches. The handler
// mounted in the HTTPS server, and --seed, are covered in
// test/fake-github.test.mjs.
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { createApi, initialState, operationName, repositoryView, workflowId } from '../scripts/integration/fake-github-api.mjs';

const SHA = 'a'.repeat(40);
const scratch = mkdtempSync(path.join(tmpdir(), 'fake-github-api-'));
after(() => rmSync(scratch, { recursive: true, force: true }));

/** Git with a fixed identity in DIR; its output, trimmed. */
function git(dir, ...args) {
  return execFileSync('git', ['-C', dir, '-c', 'user.name=test', '-c', 'user.email=test@example.invalid', ...args], { encoding: 'utf8' }).trim();
}

/**
 * Bare repositories o/r and o/other, each with one commit on main, and the
 * options createApi takes to reach them with the real git: `{ options, dir,
 * commit }`, DIR the directory of o/r.
 */
let made = 0;
function repositories() {
  made += 1;
  const root = path.join(scratch, `repos-${made}`);
  const work = path.join(root, 'work');
  execFileSync('git', ['init', '-q', '--initial-branch=main', work]);
  writeFileSync(path.join(work, 'a.txt'), 'a\n');
  git(work, 'add', 'a.txt');
  git(work, 'commit', '-q', '-m', 'first');
  for (const name of ['r', 'other']) execFileSync('git', ['clone', '-q', '--bare', work, path.join(root, 'o', `${name}.git`)]);
  const repository = (owner, name) => {
    const dir = path.join(root, owner, `${name}.git`);
    return existsSync(dir) ? dir : null;
  };
  const run = (dir, args) =>
    new Promise((resolve) => {
      execFile('git', args, { cwd: dir, encoding: 'buffer' }, (error, stdout, stderr) => resolve({ code: error ? error.code : 0, stdout, stderr: stderr.toString() }));
    });
  return { options: { repository, git: run }, dir: path.join(root, 'o/r.git'), commit: git(work, 'rev-parse', 'HEAD') };
}

/** The content type RES was answered with. */
function written(res) {
  return res.headers['content-type'];
}

/** A handler over STATE, logging into ENTRIES, and a caller that resolves to `{ status, body, headers }`. */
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
    const handled = await handle({ method, url, headers: headers ?? { host: `${host}:443` } }, res, raw);
    if (!handled) return { handled };
    const text = Buffer.isBuffer(res.data) ? res.data.toString() : res.data;
    return { handled, status: res.status, headers: res.headers, text, body: text && written(res).includes('json') ? JSON.parse(text) : undefined };
  };
  return { state, entries, call };
}

test('initialState gives every collection, seeded over; workflowId is stable and positive', () => {
  assert.deepEqual(initialState(), { releases: [], runs: [], dispatches: [], pulls: [], pushes: [], sarifs: [] });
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
  assert.equal((await call('GET', '/repos/o/r/releases/tags/%E0%A4%A')).status, 400, 'a malformed escape');
  assert.equal(created.body.html_url, 'https://github.com/o/r/releases/tag/v1');
  assert.equal(created.body.upload_url, 'https://uploads.github.com/repos/o/r/releases/8/assets{?name,label}');
  assert.equal((await call('POST', '/repos/o/r/releases', { body: { tag_name: 'v1' } })).status, 422);
  const viewed = await call('GET', '/repos/o/r/releases/tags/v1');
  assert.deepEqual([viewed.body.name, viewed.body.body, viewed.body.draft, viewed.body.prerelease], ['One', '', false, true]);
  const other = await call('GET', '/repos/o/other/releases/tags/v1');
  assert.deepEqual([other.body.id, other.body.name, other.body.assets], [7, '', []]);
  assert.equal((await call('GET', '/repos/o/r/releases/tags/v9')).status, 404);

  const edited = await call('PATCH', '/repos/o/r/releases/8', { body: { prerelease: false, body: 'notes', id: 1, repository: 'x/y', assets: [{ id: 3 }] } });
  assert.deepEqual([edited.status, edited.body.prerelease, edited.body.body, edited.body.id, edited.body.assets], [200, false, 'notes', 8, []]);
  assert.equal(state.releases[1].repository, 'o/r', 'an edit never moves a release');
  assert.equal((await call('PATCH', '/repos/o/r/releases/99', { body: {} })).status, 404);

  const upload = (id, name, data) => call('POST', `/repos/o/r/releases/${id}/assets?name=${name}`, { host: 'uploads.github.com', body: data });
  const asset = await upload(8, 'app.apk', 'apk bytes');
  assert.equal(asset.status, 201);
  assert.deepEqual([asset.body.id, asset.body.name, asset.body.size], [1, 'app.apk', 9]);
  assert.equal(asset.body.url, 'https://api.github.com/repos/o/r/releases/assets/1');
  assert.equal(asset.body.browser_download_url, 'https://github.com/o/r/releases/download/v1/app.apk');
  assert.equal((await upload(99, 'x', 'x')).status, 404);
  assert.match((await upload(8, 'app.apk', 'again')).body.message, /already exists/, 'a duplicate name is a 422');
  const unnamed = await call('POST', '/repos/o/r/releases/8/assets', { host: 'uploads.github.com', body: 'x' });
  assert.deepEqual([unnamed.status, unnamed.body.message], [422, 'Validation Failed: name is required']);
  const otherAsset = await upload(7, 'b.txt', 'b');
  assert.equal(otherAsset.body.id, 2, 'asset ids are unique across releases');
  assert.equal((await call('PUT', '/repos/o/r/releases/8/assets?name=a', { host: 'uploads.github.com' })).handled, false);

  const download = await call('GET', '/repos/o/r/releases/assets/1');
  assert.deepEqual([download.status, download.headers['content-type'], download.text], [200, 'application/octet-stream', 'apk bytes']);
  assert.equal((await call('GET', '/repos/o/r/releases/assets/2')).status, 404, 'an asset of another repository');
  state.releases[0].assets.push({ id: 5, name: 'empty' });
  assert.equal((await call('GET', '/repos/o/other/releases/assets/5')).text, '');
  assert.equal((await call('DELETE', '/repos/o/r/releases/assets/1')).status, 204);
  assert.deepEqual(state.releases[1].assets, []);
  assert.equal((await call('DELETE', '/repos/o/r/releases/assets/1')).status, 404);

  assert.equal((await call('DELETE', '/repos/o/r/releases/8')).status, 204);
  assert.deepEqual(state.releases.map((release) => release.id), [7]);
  assert.equal((await call('DELETE', '/repos/o/r/releases/8')).status, 404);
  state.releases.push({ id: 20, repository: 'o/r', tag_name: 'v0' });
  assert.equal((await call('GET', '/repos/o/r/releases/assets/1')).status, 404, 'a release with no assets');
});

test('runs: list by head_sha and status, read one, cancel, rerun the failed jobs, and each one that is not there', async () => {
  const { state, call } = api({
    runs: [
      { id: 1, repository: 'o/r', workflow: 'ci.yml', head_sha: SHA, status: 'in_progress' },
      { id: 2, repository: 'o/r', workflow: 'ci.yml', head_sha: 'b'.repeat(40), status: 'completed', conclusion: 'failure', head_branch: 'x', event: 'pull_request' },
      { id: 3, repository: 'o/other', workflow: 'ci.yml', head_sha: SHA, status: 'in_progress' },
    ],
  });
  assert.deepEqual((await call('GET', '/repos/o/r/actions/runs')).body.total_count, 2);
  const listed = await call('GET', `/repos/o/r/actions/runs?head_sha=${SHA}&status=in_progress&per_page=100`);
  assert.deepEqual(listed.body.workflow_runs.map((run) => [run.id, run.head_branch, run.event, run.conclusion]), [[1, 'main', 'push', null]]);
  assert.equal((await call('GET', '/repos/o/r/actions/runs?status=queued')).body.total_count, 0);
  const one = await call('GET', '/repos/o/r/actions/runs/2');
  assert.deepEqual([one.body.conclusion, one.body.head_branch, one.body.path, one.body.workflow_id], ['failure', 'x', '.github/workflows/ci.yml', workflowId('ci.yml')]);
  assert.equal((await call('GET', '/repos/o/r/actions/runs/3')).status, 404);
  assert.equal((await call('POST', '/repos/o/r/actions/runs/1/cancel')).status, 202);
  assert.deepEqual([state.runs[0].status, state.runs[0].conclusion], ['completed', 'cancelled']);
  assert.equal((await call('POST', '/repos/o/r/actions/runs/9/cancel')).status, 404);
  assert.equal((await call('POST', '/repos/o/r/actions/runs/2/rerun-failed-jobs')).status, 201);
  assert.equal((await call('POST', '/repos/o/r/actions/runs/2/rerun-failed-jobs')).status, 201);
  assert.deepEqual([state.runs[1].status, state.runs[1].conclusion, state.runs[1].reruns], ['queued', null, 2]);
  assert.equal((await call('POST', '/repos/o/r/actions/runs/9/rerun-failed-jobs')).status, 404);
});

test('workflows: looked up by file name, their runs by commit, and a dispatch recorded; an id never looked up is a 404', async () => {
  const { state, call } = api({
    runs: [
      { id: 1, repository: 'o/r', workflow: 'ci.yml', head_sha: SHA, status: 'completed', conclusion: 'success' },
      { id: 2, repository: 'o/r', workflow: 'cd.yml', head_sha: SHA, status: 'completed', conclusion: 'success' },
    ],
  });
  const id = workflowId('ci.yml');
  assert.equal((await call('POST', `/repos/o/r/actions/workflows/${id}/dispatches`, { body: { ref: 'main' } })).status, 404);
  const workflow = await call('GET', '/repos/o/r/actions/workflows/ci.yml');
  assert.deepEqual(workflow.body, { id, name: 'ci.yml', path: '.github/workflows/ci.yml', state: 'active' });
  assert.deepEqual((await call('GET', `/repos/o/r/actions/workflows/${id}/runs?head_sha=${SHA}`)).body.workflow_runs.map((run) => run.id), [1]);
  assert.equal((await call('GET', `/repos/o/r/actions/workflows/${id}/runs?head_sha=${'c'.repeat(40)}`)).body.total_count, 0);
  assert.equal((await call('GET', `/repos/o/r/actions/workflows/${id}/runs`)).body.total_count, 1);
  assert.equal((await call('POST', `/repos/o/r/actions/workflows/${id}/dispatches`, { body: { ref: 'release-please--main', inputs: { a: '1' } } })).status, 204);
  assert.equal((await call('POST', `/repos/o/r/actions/workflows/${id}/dispatches`, { body: { ref: 'main' } })).status, 204);
  assert.deepEqual(state.dispatches, [
    { repository: 'o/r', workflow: 'ci.yml', ref: 'release-please--main', inputs: { a: '1' } },
    { repository: 'o/r', workflow: 'ci.yml', ref: 'main', inputs: {} },
  ]);
});

test('the App installation and its token, and SARIF uploads with their processing status', async () => {
  const { state, call } = api();
  assert.deepEqual((await call('GET', '/repos/o/r/installation')).body.account, { login: 'o' });
  const token = await call('POST', '/app/installations/1/access_tokens', { body: {} });
  assert.deepEqual([token.status, token.body.token], [201, 'ghs_fake-installation-token']);
  const sarif = await call('POST', '/repos/o/r/code-scanning/sarifs', { body: { commit_sha: SHA, ref: 'refs/heads/main', sarif: 'H4sI', tool_names: ['semgrep'] } });
  assert.deepEqual(sarif.body, { id: 'sarif-1', url: 'https://api.github.com/repos/o/r/code-scanning/sarifs/sarif-1' });
  assert.deepEqual(state.sarifs, [{ repository: 'o/r', id: 'sarif-1', commit_sha: SHA, ref: 'refs/heads/main', tool_names: ['semgrep'] }]);
  assert.equal((await call('GET', '/repos/o/r/code-scanning/sarifs/sarif-1')).body.processing_status, 'complete');
  assert.equal((await call('GET', '/repos/o/other/code-scanning/sarifs/sarif-1')).status, 404);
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
  });
});

test('GraphQL: gh pr view, gh pr edit, gh pr list --label and gh release list, by operation name', async () => {
  const { state, call } = api({
    pulls: [
      { repository: 'o/r', number: 4, title: 'chore(main): release 1.2.0', body: 'old', labels: ['autorelease: pending'], headRefName: 'release-please--main' },
      { repository: 'o/r', number: 5, state: 'CLOSED', labels: ['autorelease: pending'] },
      { repository: 'o/r', number: 6 },
    ],
    releases: [
      { id: 1, repository: 'o/r', tag_name: 'v1.0.0' },
      { id: 2, repository: 'o/r', tag_name: 'v1.1.0', name: 'One one', draft: true, prerelease: true },
      { id: 3, repository: 'o/other', tag_name: 'v9' },
    ],
  });
  const graphql = (body) => call('POST', '/graphql', { body });

  const viewed = await graphql({ query: 'query PullRequestByNumber($owner: String!) { x }', variables: { owner: 'o', repo: 'r', pr_number: 4 } });
  const pull = viewed.body.data.repository.pullRequest;
  assert.deepEqual([pull.id, pull.body, pull.state, pull.url, pull.labels.nodes], ['PR_o/r#4', 'old', 'OPEN', 'https://github.com/o/r/pull/4', [{ name: 'autorelease: pending' }]]);
  const bare = (await graphql({ operationName: 'PullRequestByNumber', variables: { owner: 'o', repo: 'r', pr_number: 6 } })).body.data.repository.pullRequest;
  assert.deepEqual([bare.title, bare.body, bare.headRefName, bare.baseRefName, bare.labels.totalCount], ['', '', '', 'main', 0]);
  const missing = await graphql({ operationName: 'PullRequestByNumber', variables: { owner: 'o', repo: 'r', pr_number: 9 } });
  assert.deepEqual([missing.status, missing.body.errors[0].type], [200, 'NOT_FOUND']);

  const updated = await graphql({ query: 'mutation PullRequestUpdate($input: UpdatePullRequestInput!) { x }', variables: { input: { pullRequestId: 'PR_o/r#4', body: 'new', title: 'T' } } });
  assert.deepEqual(updated.body.data, { updatePullRequest: { pullRequest: { id: 'PR_o/r#4' } } });
  assert.deepEqual([state.pulls[0].body, state.pulls[0].title, state.pulls[0].baseRefName], ['new', 'T', undefined]);
  assert.equal((await graphql({ operationName: 'PullRequestUpdate', variables: { input: { pullRequestId: 'PR_o/r#9' } } })).body.errors[0].type, 'NOT_FOUND');
  assert.equal((await graphql({ operationName: 'PullRequestUpdate' })).body.errors[0].type, 'NOT_FOUND');

  const search = async (q) => (await graphql({ operationName: 'PullRequestSearch', variables: { q, limit: 30 } })).body.data.search.nodes.map((node) => node.number);
  assert.deepEqual(await search('repo:o/r is:pr is:open label:"autorelease: pending"'), [4]);
  assert.deepEqual(await search('repo:o/r is:pr state:closed'), [5]);
  assert.deepEqual(await search('repo:o/r is:pr label:other'), []);
  assert.deepEqual(await search('repo:o/r is:pr'), [4, 5, 6]);
  assert.deepEqual((await graphql({ operationName: 'PullRequestSearch' })).body.data.search.issueCount, 0);

  const releases = (await graphql({ operationName: 'RepositoryReleaseList', variables: { owner: 'o', name: 'r' } })).body.data.repository.releases.nodes;
  assert.deepEqual(releases.map((node) => [node.tagName, node.name, node.isDraft, node.isPrerelease]), [['v1.1.0', 'One one', true, true], ['v1.0.0', '', false, false]]);

  assert.equal((await graphql({ operationName: 'RepositoryFindRef' })).handled, false, 'an unknown operation is undeclared');
  assert.equal((await graphql({ query: '{ viewer { login } }' })).handled, false);
  assert.equal((await call('POST', '/graphql', { body: 'not json' })).handled, false);
  assert.equal((await call('POST', '/graphql')).handled, false);
});

test('operationName reads the field, else the name in the query text', () => {
  assert.equal(operationName({ operationName: 'A', query: 'query B { x }' }), 'A');
  assert.equal(operationName({ query: '  mutation PullRequestUpdate { x }' }), 'PullRequestUpdate');
  assert.equal(operationName({ query: '{ x }' }), undefined);
  assert.equal(operationName({}), undefined);
});

test('anything else is undeclared: other paths, methods and hosts, and a request with no Host header', async () => {
  const { entries, call } = api();
  for (const [method, url, host] of [
    ['GET', '/repos/o/r/pulls'],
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

