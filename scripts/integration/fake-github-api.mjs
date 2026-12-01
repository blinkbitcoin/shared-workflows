// The REST and GraphQL API of the fake GitHub (fake-github.mjs mounts it for
// api.github.com and uploads.github.com): the calls the workflows and the
// scripts they run make, answered from in-memory state, and nothing else.
//
// The state, seeded per scenario (fake-github.mjs --seed FILE) and answered at
// GET /__state:
//
//   { releases: [{ id, repository, tag_name, name, body, draft, prerelease,
//                  make_latest, assets: [{ id, name, size, data (base64) }] }],
//     runs: [{ id, repository, workflow (file name), head_sha, head_branch,
//              status, conclusion, reruns }],
//     dispatches: [{ repository, workflow, ref, inputs }],
//     pulls: [{ repository, number, title, body, state, labels: [names],
//               headRefName, baseRefName }],
//     pushes: [...] (fake-github.mjs records them), sarifs: [{ repository,
//              id, commit_sha, ref, tool_name }] }
//
// Refs are not state: they live in the bare repositories, as on GitHub, where
// the refs API, a push and a release's tag share one namespace. So a tag that
// was pushed cannot be reserved again, a ref the API makes can be cloned, and
// creating a release makes its tag when the repository lacks it.
// repositoryView gives one repository's flat view, which fake-github.mjs
// serves at GET /__state?repository=<owner>/<repository>.
//
// Each route names the line that calls it. A route nothing here calls is not
// declared: the handler returns false and the caller answers 501.

/** An owner or repository name: no path separator, and no leading dot or dash. */
const NAME = '[A-Za-z0-9_][A-Za-z0-9_.-]*?';
const REPO = `^/repos/(${NAME})/(${NAME})`;

/** The state a run starts from: every collection empty, then SEED's over them. */
export function initialState(seed = {}) {
  return { releases: [], runs: [], dispatches: [], pulls: [], pushes: [], sarifs: [], ...seed };
}

/** A stable positive number for a workflow file name: the id the API gives it. */
export function workflowId(file) {
  let hash = 2166136261;
  for (const char of file) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619) >>> 0;
  return hash % 1_000_000_000;
}

/** The highest id in ITEMS plus one, at least 1. */
function nextId(items) {
  return items.reduce((top, item) => Math.max(top, item.id), 0) + 1;
}

/** BODY parsed as JSON, or an empty object for an empty or unreadable body. */
function json(body) {
  try {
    return JSON.parse(body.toString() || '{}');
  } catch {
    return {};
  }
}

/** The fields of a release a create or an edit may set; never its id, repository or assets. */
const EDITABLE = ['tag_name', 'target_commitish', 'name', 'body', 'draft', 'prerelease', 'make_latest', 'discussion_category_name', 'generate_release_notes'];

/** The editable fields of FIELDS. */
function editable(fields) {
  return Object.fromEntries(Object.entries(fields).filter(([key]) => EDITABLE.includes(key)));
}

/** The items of LIST that belong to REPOSITORY, without the repository field. */
function belonging(list, repository) {
  return list.filter((item) => item.repository === repository).map(({ repository: _, ...rest }) => rest);
}

/**
 * One repository's flat view of STATE, what assert-run.mjs reads: REFS (its
 * refs, from the bare repository, without the leading `refs/`), its releases
 * as `{ tag, name, draft, prerelease, assets: [names] }`, and its pushes,
 * dispatches, runs, pulls and SARIF uploads.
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
  };
}

/** A release as the REST API shows it. */
function releaseView(release) {
  const [owner, name] = release.repository.split('/');
  const api = `https://api.github.com/repos/${release.repository}`;
  return {
    id: release.id,
    tag_name: release.tag_name,
    name: release.name ?? '',
    body: release.body ?? '',
    draft: Boolean(release.draft),
    prerelease: Boolean(release.prerelease),
    url: `${api}/releases/${release.id}`,
    html_url: `https://github.com/${owner}/${name}/releases/tag/${release.tag_name}`,
    upload_url: `https://uploads.github.com/repos/${release.repository}/releases/${release.id}/assets{?name,label}`,
    assets: (release.assets ?? []).map((asset) => ({
      id: asset.id,
      name: asset.name,
      size: asset.size,
      state: 'uploaded',
      content_type: 'application/octet-stream',
      url: `${api}/releases/assets/${asset.id}`,
      browser_download_url: `https://github.com/${owner}/${name}/releases/download/${release.tag_name}/${asset.name}`,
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
 * it is not there; GIT(dir, args) runs git there and resolves to `{ code,
 * stdout, stderr }` (fake-github.mjs passes its own runner). The refs and the
 * two routes actions/checkout asks are answered from the repository.
 */
export function createApi(state, log, { repository = () => null, git } = {}) {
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

  /** Workflow ids gh has been given, back to their file names. */
  const workflows = new Map();

  return async (req, res, body = Buffer.alloc(0)) => {
    const host = (req.headers.host ?? '').replace(/:\d+$/, '').toLowerCase();
    const queryAt = req.url.indexOf('?');
    const pathname = queryAt < 0 ? req.url : req.url.slice(0, queryAt);
    const parameters = new URLSearchParams(queryAt < 0 ? '' : req.url.slice(queryAt + 1));
    const answer = (status, value, outcome = status === 404 ? 'not-found' : 'served') => {
      const text = value === undefined ? '' : JSON.stringify(value);
      res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(text) });
      res.end(text);
      log({ service: 'github', host, method: req.method, path: req.url, status, outcome });
      return true;
    };
    const notFound = () => answer(404, { message: 'Not Found' });
    const on = (method, pattern) => (req.method === method ? new RegExp(`${REPO}${pattern}$`).exec(pathname) : null);
    let route;

    if (host === 'uploads.github.com') {
      // gh release upload, scripts/release/release-assets.sh:172.
      if ((route = on('POST', '/releases/(\\d+)/assets'))) {
        const release = state.releases.find((item) => item.id === Number(route[3]));
        if (!release) return notFound();
        const name = parameters.get('name');
        release.assets ??= [];
        if (!name || release.assets.some((asset) => asset.name === name)) {
          return answer(422, { message: name ? `Validation Failed: an asset named ${name} already exists` : 'Validation Failed: name is required' });
        }
        const asset = { id: nextId(state.releases.flatMap((item) => item.assets ?? [])), name, size: body.length, data: body.toString('base64') };
        release.assets.push(asset);
        return answer(201, releaseView(release).assets.at(-1));
      }
      return false;
    }
    if (host !== 'api.github.com') return false;

    // gh pr view, gh pr edit (scripts/release/pr-store-notes.sh:87, :144),
    // gh pr list (scripts/release/resolve-version.sh:137) and gh release list
    // (scripts/ota/baseline.sh:27) ask GraphQL.
    if (req.method === 'POST' && pathname === '/graphql') return graphql(state, json(body), answer);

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

    const full = (match) => `${match[1]}/${match[2]}`;

    // git refs, kept in the bare repository: scripts/lib/common.sh:372 reads
    // one (404 when it is not there), scripts/release/reserve-tag.sh:37
    // creates one (422 when it is), scripts/release/unreserve-tag.sh:13 and gh
    // release delete --cleanup-tag (scripts/release/release-assets.sh:318)
    // delete one.
    if ((route = on('GET', '/git/ref/(.+)'))) {
      const dir = repository(route[1], route[2]);
      const sha = dir && (await refSha(dir, `refs/${route[3]}`));
      return sha ? answer(200, { ref: `refs/${route[3]}`, object: { sha, type: 'commit' } }) : notFound();
    }
    if ((route = on('POST', '/git/refs'))) {
      const dir = repository(route[1], route[2]);
      if (!dir) return notFound();
      const { ref = '', sha = '' } = json(body);
      const valid = ref.startsWith('refs/') && /^[0-9a-f]{40}$/.test(sha) && (await git(dir, ['check-ref-format', ref])).code === 0;
      if (!valid) return answer(422, { message: 'Invalid request' });
      if (await refSha(dir, ref)) return answer(422, { message: 'Reference already exists' });
      if ((await git(dir, ['update-ref', ref, sha, ''])).code !== 0) return answer(422, { message: 'Object does not exist' });
      return answer(201, { ref, object: { sha, type: 'commit' } });
    }
    if ((route = on('DELETE', '/git/refs/(.+)'))) {
      const dir = repository(route[1], route[2]);
      const ref = `refs/${route[3]}`;
      if (!dir || !(await refSha(dir, ref))) return answer(422, { message: 'Reference does not exist' });
      await gitValue(dir, ['update-ref', '-d', ref]);
      return answer(204);
    }

    // Releases. gh release view, download, upload, edit and delete look a
    // release up by its tag first: scripts/release/release-assets.sh:114,
    // :339, :359, scripts/release/release-body.sh:23,
    // scripts/security/binaries-fetch.sh:27, :34,
    // scripts/release/release-assets-fetch.sh:29, scripts/ota/baseline.sh:38.
    const releaseIn = (match, test) => state.releases.find((item) => item.repository === full(match) && test(item));
    if ((route = on('GET', '/releases/tags/(.+)'))) {
      let tag;
      try {
        tag = decodeURIComponent(route[3]);
      } catch {
        return answer(400, { message: `Bad tag: ${route[3]}` });
      }
      const release = releaseIn(route, (item) => item.tag_name === tag);
      return release ? answer(200, releaseView(release)) : notFound();
    }
    // gh release create, scripts/release/release-assets.sh:260. The tag is
    // made at target_commitish (the default branch by default) when the
    // repository lacks it.
    if ((route = on('POST', '/releases'))) {
      const dir = repository(route[1], route[2]);
      if (!dir) return notFound();
      const fields = editable(json(body));
      if (!fields.tag_name) return answer(422, { message: 'tag_name is required' });
      if (releaseIn(route, (item) => item.tag_name === fields.tag_name)) return answer(422, { message: 'Validation Failed: already_exists' });
      const tag = `refs/tags/${fields.tag_name}`;
      if (!(await refSha(dir, tag))) {
        const target = await git(dir, ['rev-parse', '--verify', '--quiet', `${fields.target_commitish ?? 'HEAD'}^{commit}`]);
        if (target.code !== 0 || (await git(dir, ['check-ref-format', tag])).code !== 0) {
          return answer(422, { message: `Validation Failed: cannot make tag ${fields.tag_name} at ${fields.target_commitish ?? 'HEAD'}` });
        }
        await gitValue(dir, ['update-ref', tag, target.stdout.toString().trim(), '']);
      }
      const release = { id: nextId(state.releases), repository: full(route), ...fields, assets: [] };
      state.releases.push(release);
      return answer(201, releaseView(release));
    }
    // gh release edit, scripts/release/release-assets.sh:251, :307, :327, :344.
    if ((route = on('PATCH', '/releases/(\\d+)'))) {
      const release = releaseIn(route, (item) => item.id === Number(route[3]));
      if (!release) return notFound();
      Object.assign(release, editable(json(body)));
      return answer(200, releaseView(release));
    }
    // gh release delete, scripts/release/release-assets.sh:318.
    if ((route = on('DELETE', '/releases/(\\d+)'))) {
      const release = releaseIn(route, (item) => item.id === Number(route[3]));
      if (!release) return notFound();
      state.releases.splice(state.releases.indexOf(release), 1);
      return answer(204);
    }
    // An asset: gh release download fetches it (scripts/release/release-assets.sh:282,
    // scripts/release/release-assets-fetch.sh:29, scripts/security/binaries-fetch.sh:34,
    // scripts/ota/baseline.sh:38), gh release upload --clobber deletes the one
    // it replaces (scripts/release/release-assets.sh:172).
    const assetIn = (match) => {
      const id = Number(match[3]);
      const release = releaseIn(match, (item) => (item.assets ?? []).some((asset) => asset.id === id));
      return release && { release, asset: release.assets.find((asset) => asset.id === id) };
    };
    if ((route = on('GET', '/releases/assets/(\\d+)'))) {
      const found = assetIn(route);
      if (!found) return notFound();
      const data = Buffer.from(found.asset.data ?? '', 'base64');
      res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': data.length });
      res.end(data);
      log({ service: 'github', host, method: req.method, path: req.url, status: 200, outcome: 'served' });
      return true;
    }
    if ((route = on('DELETE', '/releases/assets/(\\d+)'))) {
      const found = assetIn(route);
      if (!found) return notFound();
      found.release.assets.splice(found.release.assets.indexOf(found.asset), 1);
      return answer(204);
    }

    // Actions. scripts/ci/cancel-runs.sh:19 lists runs by head_sha and status.
    const runsIn = (match) => state.runs.filter((run) => run.repository === full(match));
    if ((route = on('GET', '/actions/runs'))) {
      const runs = runsIn(route).filter(
        (run) => (!parameters.has('head_sha') || run.head_sha === parameters.get('head_sha')) && (!parameters.has('status') || run.status === parameters.get('status')),
      );
      return answer(200, { total_count: runs.length, workflow_runs: runs.map(runView) });
    }
    // gh run rerun reads the run first, scripts/release/retry.sh:39.
    const runOf = (match) => runsIn(match).find((run) => run.id === Number(match[3]));
    if ((route = on('GET', '/actions/runs/(\\d+)'))) {
      const run = runOf(route);
      return run ? answer(200, runView(run)) : notFound();
    }
    // scripts/ci/cancel-runs.sh:25.
    if ((route = on('POST', '/actions/runs/(\\d+)/cancel'))) {
      const run = runOf(route);
      if (!run) return notFound();
      Object.assign(run, { status: 'completed', conclusion: 'cancelled' });
      return answer(202, {});
    }
    // gh run rerun --failed, scripts/release/retry.sh:39.
    if ((route = on('POST', '/actions/runs/(\\d+)/rerun-failed-jobs'))) {
      const run = runOf(route);
      if (!run) return notFound();
      Object.assign(run, { status: 'queued', conclusion: null, reruns: (run.reruns ?? 0) + 1 });
      return answer(201, {});
    }
    // gh workflow run and gh run list --workflow resolve the workflow by its
    // file name first: scripts/release/require-green-run.sh:65, :83,
    // scripts/release/retry.sh:29, scripts/release/dispatch-release-pr-ci.sh:43.
    if ((route = on('GET', '/actions/workflows/([^/]+\\.ya?ml)'))) {
      const file = route[3];
      workflows.set(workflowId(file), file);
      return answer(200, { id: workflowId(file), name: file, path: `.github/workflows/${file}`, state: 'active' });
    }
    // gh run list --workflow --commit: scripts/release/require-green-run.sh:83,
    // scripts/release/retry.sh:29.
    if ((route = on('GET', '/actions/workflows/(\\d+)/runs'))) {
      const file = workflows.get(Number(route[3]));
      const runs = runsIn(route).filter((run) => run.workflow === file && (!parameters.has('head_sha') || run.head_sha === parameters.get('head_sha')));
      return answer(200, { total_count: runs.length, workflow_runs: runs.map(runView) });
    }
    // gh workflow run: scripts/release/require-green-run.sh:65,
    // scripts/release/dispatch-release-pr-ci.sh:43.
    if ((route = on('POST', '/actions/workflows/(\\d+)/dispatches'))) {
      const file = workflows.get(Number(route[3]));
      if (!file) return notFound();
      const { ref, inputs = {} } = json(body);
      state.dispatches.push({ repository: full(route), workflow: file, ref, inputs });
      return answer(204);
    }

    // actions/create-github-app-token (.github/workflows/pr-release.yml:117,
    // .github/workflows/publish-github-release.yml:129): the installation of
    // the current repository, then a token for it.
    if ((route = on('GET', '/installation'))) {
      return answer(200, { id: 1, app_slug: 'release-tagger', account: { login: route[1] } });
    }
    if (req.method === 'POST' && /^\/app\/installations\/\d+\/access_tokens$/.test(pathname)) {
      return answer(201, { token: 'ghs_fake-installation-token', expires_at: '2099-01-01T00:00:00Z', permissions: {}, repository_selection: 'selected' });
    }

    // github/codeql-action/upload-sarif, .github/workflows/check-security.yml:832:
    // the upload, then its processing status.
    if ((route = on('POST', '/code-scanning/sarifs'))) {
      const { commit_sha, ref, tool_names } = json(body);
      const id = `sarif-${state.sarifs.length + 1}`;
      state.sarifs.push({ repository: full(route), id, commit_sha, ref, tool_names });
      return answer(202, { id, url: `https://api.github.com/repos/${full(route)}/code-scanning/sarifs/${id}` });
    }
    if ((route = on('GET', '/code-scanning/sarifs/([^/]+)'))) {
      const known = state.sarifs.some((sarif) => sarif.repository === full(route) && sarif.id === route[3]);
      return known ? answer(200, { processing_status: 'complete', errors: null }) : notFound();
    }
    return false;
  };
}

/** The operation a GraphQL REQUEST names: its operationName, else the name in its query text. */
export function operationName(request) {
  return request.operationName ?? /^\s*(?:query|mutation)\s+(\w+)/.exec(request.query ?? '')?.[1];
}

/** GraphQL: the operations gh sends, by name; false for any other. */
function graphql(state, request, answer) {
  const variables = request.variables ?? {};
  const data = (value) => answer(200, { data: value });
  switch (operationName(request)) {
    case 'PullRequestByNumber': {
      const repository = `${variables.owner}/${variables.repo}`;
      const pull = state.pulls.find((item) => item.repository === repository && item.number === variables.pr_number);
      if (!pull) return answer(200, { data: { repository: { pullRequest: null } }, errors: [{ type: 'NOT_FOUND', message: `Could not resolve to a PullRequest with the number of ${variables.pr_number}.` }] });
      return data({ repository: { pullRequest: pullView(pull) } });
    }
    case 'PullRequestUpdate': {
      const { pullRequestId, ...fields } = variables.input ?? {};
      const pull = state.pulls.find((item) => pullView(item).id === pullRequestId);
      if (!pull) return answer(200, { data: { updatePullRequest: null }, errors: [{ type: 'NOT_FOUND', message: `Could not resolve to a node with the global id of '${pullRequestId}'` }] });
      for (const key of ['title', 'body', 'baseRefName']) if (key in fields) pull[key] = fields[key];
      return data({ updatePullRequest: { pullRequest: { id: pullRequestId } } });
    }
    case 'PullRequestSearch': {
      const search = String(variables.q ?? '');
      const repository = /repo:(\S+)/.exec(search)?.[1];
      const labels = [...search.matchAll(/label:(?:"([^"]+)"|(\S+))/g)].map((match) => match[1] ?? match[2]);
      const wanted = /(?:is|state):(open|closed|merged)/.exec(search)?.[1]?.toUpperCase();
      const nodes = state.pulls
        .filter((pull) => pull.repository === repository)
        .filter((pull) => !wanted || (pull.state ?? 'OPEN') === wanted)
        .filter((pull) => labels.every((label) => (pull.labels ?? []).includes(label)))
        .map(pullView);
      return data({ search: { issueCount: nodes.length, nodes, pageInfo: { hasNextPage: false, endCursor: null } } });
    }
    case 'RepositoryReleaseList': {
      const repository = `${variables.owner}/${variables.name}`;
      const nodes = state.releases
        .filter((release) => release.repository === repository)
        .toReversed()
        .map((release) => ({
          name: release.name ?? '',
          tagName: release.tag_name,
          isDraft: Boolean(release.draft),
          isPrerelease: Boolean(release.prerelease),
          isLatest: false,
          createdAt: '2026-01-01T00:00:00Z',
          publishedAt: '2026-01-01T00:00:00Z',
        }));
      return data({ repository: { releases: { nodes, pageInfo: { hasNextPage: false, endCursor: null } } } });
    }
    default:
      return false;
  }
}
