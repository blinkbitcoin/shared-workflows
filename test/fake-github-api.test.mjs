// scripts/integration/fake-github-api.mjs: the REST and GraphQL API of the
// fake GitHub, answered from in-memory state.
//
// Every route is driven in-process through the handler, with the state
// asserted after each call: git refs (a missing ref is a 404, which
// reserve-tag.sh relies on; creating an existing ref is a 422), releases and
// their assets (upload on uploads.github.com, download, the --clobber delete),
// workflow runs, reruns, cancels, workflow lookups and dispatches, gh's
// GraphQL operations for pull requests and the release list (an unknown
// operation is undeclared), the App installation token, SARIF uploads, the two
// routes actions/checkout asks, and every route a 404 reaches. The handler
// mounted in the HTTPS server, and --seed, are covered in
// test/fake-github.test.mjs.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApi, initialState, operationName, workflowId } from '../scripts/integration/fake-github-api.mjs';

const SHA = 'a'.repeat(40);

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
  assert.deepEqual(initialState(), { refs: {}, releases: [], runs: [], dispatches: [], pulls: [], pushes: [], sarifs: [] });
  assert.deepEqual(initialState({ pulls: [{ number: 1 }] }).pulls, [{ number: 1 }]);
  assert.equal(workflowId('ci.yml'), workflowId('ci.yml'));
  assert.notEqual(workflowId('ci.yml'), workflowId('cd.yml'));
  assert.ok(workflowId('ci.yml') > 0);
});

test('git refs: a missing ref is a 404, a created one reads back, an existing one is a 422, a deleted one is gone', async () => {
  const { state, entries, call } = api({ refs: { 'o/r': { 'refs/heads/main': SHA } } });
  const missing = await call('GET', '/repos/o/r/git/ref/tags/v1');
  assert.equal(missing.status, 404);
  assert.deepEqual(missing.body, { message: 'Not Found' });
  assert.equal(entries.at(-1).outcome, 'not-found');
  assert.equal((await call('POST', '/repos/o/r/git/refs', { body: { ref: 'refs/tags/v1', sha: SHA } })).status, 201);
  assert.deepEqual(state.refs['o/r'], { 'refs/heads/main': SHA, 'refs/tags/v1': SHA });
  assert.deepEqual((await call('GET', '/repos/o/r/git/ref/tags/v1')).body, { ref: 'refs/tags/v1', object: { sha: SHA, type: 'commit' } });
  const again = await call('POST', '/repos/o/r/git/refs', { body: { ref: 'refs/tags/v1', sha: SHA } });
  assert.equal(again.status, 422);
  assert.match(again.body.message, /already exists/);
  for (const body of [{}, { ref: 'refs/tags/v2' }, { ref: 'tags/v2', sha: SHA }, 'not json', undefined]) {
    assert.equal((await call('POST', '/repos/o/r/git/refs', { body })).status, 422, JSON.stringify(body));
  }
  assert.equal((await call('POST', '/repos/n/new/git/refs', { body: { ref: 'refs/tags/v1', sha: SHA } })).status, 201);
  assert.deepEqual(state.refs['n/new'], { 'refs/tags/v1': SHA });
  const deleted = await call('DELETE', '/repos/o/r/git/refs/tags/v1');
  assert.equal(deleted.status, 204);
  assert.equal(deleted.text, '');
  assert.deepEqual(state.refs['o/r'], { 'refs/heads/main': SHA });
  assert.equal((await call('DELETE', '/repos/o/r/git/refs/tags/v1')).status, 422);
  assert.deepEqual(entries[0], { service: 'github', host: 'api.github.com', method: 'GET', path: '/repos/o/r/git/ref/tags/v1', status: 404, outcome: 'not-found' });
});

test('releases: create, view by tag, edit, upload, download, the clobber delete, delete, and each one that is not there', async () => {
  const { state, call } = api({ releases: [{ id: 7, repository: 'o/other', tag_name: 'v1' }] });
  assert.equal((await call('POST', '/repos/o/r/releases', { body: {} })).status, 422);
  const created = await call('POST', '/repos/o/r/releases', { body: { tag_name: 'v1', name: 'One', prerelease: true } });
  assert.equal(created.status, 201);
  assert.equal(created.body.id, 8);
  assert.equal(created.body.html_url, 'https://github.com/o/r/releases/tag/v1');
  assert.equal(created.body.upload_url, 'https://uploads.github.com/repos/o/r/releases/8/assets{?name,label}');
  assert.equal((await call('POST', '/repos/o/r/releases', { body: { tag_name: 'v1' } })).status, 422);
  const viewed = await call('GET', '/repos/o/r/releases/tags/v1');
  assert.deepEqual([viewed.body.name, viewed.body.body, viewed.body.draft, viewed.body.prerelease], ['One', '', false, true]);
  const other = await call('GET', '/repos/o/other/releases/tags/v1');
  assert.deepEqual([other.body.id, other.body.name, other.body.assets], [7, '', []]);
  assert.equal((await call('GET', '/repos/o/r/releases/tags/v9')).status, 404);

  const edited = await call('PATCH', '/repos/o/r/releases/8', { body: { prerelease: false, body: 'notes' } });
  assert.deepEqual([edited.status, edited.body.prerelease, edited.body.body], [200, false, 'notes']);
  assert.equal((await call('PATCH', '/repos/o/r/releases/99', { body: {} })).status, 404);

  const upload = (id, name, data) => call('POST', `/repos/o/r/releases/${id}/assets?name=${name}`, { host: 'uploads.github.com', body: data });
  const asset = await upload(8, 'app.apk', 'apk bytes');
  assert.equal(asset.status, 201);
  assert.deepEqual([asset.body.id, asset.body.name, asset.body.size], [1, 'app.apk', 9]);
  assert.equal(asset.body.url, 'https://api.github.com/repos/o/r/releases/assets/1');
  assert.equal(asset.body.browser_download_url, 'https://github.com/o/r/releases/download/v1/app.apk');
  assert.equal((await upload(99, 'x', 'x')).status, 404);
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

test('the routes actions/checkout asks are answered from the bare repository, and a repository not there is a 404', async () => {
  const calls = [];
  const options = {
    repository: (owner, name) => (name === 'r' ? `/repos/${owner}/${name}.git` : null),
    gitValue: async (dir, args) => { calls.push([dir, args[0]]); return args[0] === 'rev-parse' ? 'sha256' : 'trunk'; },
  };
  const { call } = api({}, options);
  assert.deepEqual((await call('GET', '/repos/o/r')).body, { full_name: 'o/r', default_branch: 'trunk', private: false });
  assert.deepEqual((await call('GET', '/repos/o/r/hash-algorithm')).body, { hash_algorithm: 'sha256' });
  assert.equal((await call('GET', '/repos/o/missing')).status, 404);
  assert.deepEqual(calls, [['/repos/o/r.git', 'symbolic-ref'], ['/repos/o/r.git', 'rev-parse']]);
  assert.equal((await api().call('GET', '/repos/o/r')).status, 404, 'no repositories by default');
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

