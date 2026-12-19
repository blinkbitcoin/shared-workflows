import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { after, describe, test } from 'node:test';
import { USAGE, assertRun, main } from '../scripts/integration/assert-run.mjs';

const roots = [];
after(() => roots.forEach((root) => rmSync(root, { recursive: true, force: true })));

const lines = (entries) => entries.map((entry) => JSON.stringify(entry)).join('\n') + '\n';
const job = (name, jobID, jobResult) => ({ job: `${name}.yml/${jobID}`, jobID, jobResult, level: 'info', msg: 'x' });

/** A run directory and scenario directory; `files` maps a relative path to its text. */
function fixture({ run = {}, scenario = {} } = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'assert-run-'));
  roots.push(root);
  const write = (base, files) => {
    for (const [name, text] of Object.entries(files)) {
      mkdirSync(path.dirname(path.join(base, name)), { recursive: true });
      writeFileSync(path.join(base, name), text);
    }
  };
  mkdirSync(path.join(root, 'run'));
  mkdirSync(path.join(root, 'scenario'));
  write(path.join(root, 'run'), run);
  write(path.join(root, 'scenario'), scenario);
  return { runDir: path.join(root, 'run'), scenarioDir: path.join(root, 'scenario') };
}

const sink = (host) => ({ service: 'sink', host, method: 'GET', path: '/', status: 200, outcome: 'sunk' });
const proxy = (outcome) => ({ service: 'proxy', host: 'registry.npmjs.org', method: 'GET', path: '/x', status: 200, outcome });
const run = (extra = {}) => ({ 'act.jsonl': lines([job('c', 'prepare', 'success')]), ...extra });

describe('assertRun', () => {
  test('a run that meets every expectation passes', () => {
    const { runDir } = fixture({
      run: run({
        'github-state.json': JSON.stringify({
          refs: { 'tags/v1.2.3': 'abc' },
          releases: [{ tag: 'v1.2.3', draft: false, prerelease: false, assets: ['app.aab', 'other'] }],
          pushes: [{ ref: 'refs/heads/gh-pages', sha: 'x' }],
        }),
        'artifacts/build-info/file.txt': 'x',
        'requests.jsonl': lines([sink('example.com'), proxy('replayed'), { service: 'ota', outcome: 'served' }]),
      }),
    });
    const result = assertRun(runDir, {
      jobs: { prepare: 'success' },
      artifacts: ['build-info'],
      github: {
        refs: { 'tags/v1.2.3': '<any>' },
        releases: [{ tag: 'v1.2.3', assets: ['app.aab'] }],
        pushes: [{ ref: 'refs/heads/gh-pages' }],
      },
      requests: { ota: '>=1', proxy: 1, sink: 0 },
    }, ['example.com']);
    assert.deepEqual(result.failures, []);
    assert.equal(result.ok, true);
    assert.deepEqual(result.jobs, { prepare: 'success' });
    assert.equal(result.requests.ota, 1);
  });

  test('a job with the wrong result, and a job that never ran, fail naming both values', () => {
    const { runDir } = fixture({ run: run() });
    const result = assertRun(runDir, { jobs: { prepare: 'failure', build: 'success' } }, []);
    assert.deepEqual(result.failures, [
      'jobs.prepare: expected failure, got success',
      "jobs.build: expected success, got none (the run's job ids: prepare)",
    ]);
  });

  test('a job of a called workflow is named by its act jobID, its padded path trimmed', () => {
    const { runDir } = fixture({
      run: {
        'act.jsonl': lines([
          { job: 'Prepare/Build prepare/Prepare  ', jobID: 'prepare', msg: 'step' },
          { job: 'Prepare/Build prepare/Prepare  ', jobID: 'prepare', jobResult: 'success' },
          { msg: 'no job' },
          { job: 'x', jobID: '', jobResult: 'success' },
          { job: null, jobID: 'y', jobResult: 'success' },
        ]),
      },
    });
    const result = assertRun(runDir, { jobs: { prepare: 'success', 'Prepare/Build prepare/Prepare': 'success' } }, []);
    assert.deepEqual(result.failures, []);
    assert.deepEqual(result.jobs, { prepare: 'success' });
  });

  test('a job act skipped is skipped; one it started without a result is none', () => {
    const { runDir } = fixture({
      run: {
        'act.jsonl': lines([
          { job: 'c/W/Deploy', jobID: 'deploy', level: 'debug', msg: "Skipping job 'Deploy' due to 'false'" },
          { job: 'c/W/iOS', jobID: 'ios', msg: '🚧  Skipping unsupported platform -- Try running with `-P macos-15=...`' },
          { job: 'c/W/Done', jobID: 'done', jobResult: 'skipped', msg: "Skipping job 'Done' due to 'false'" },
          { job: 'c/W/Done', jobID: 'done', msg: "Skipping job 'Done' due to 'false'" },
          { job: 'c/W/Slow', jobID: 'slow', msg: 'still running' },
        ]),
      },
    });
    const result = assertRun(runDir, { jobs: { deploy: 'skipped', ios: 'skipped', done: 'skipped', slow: 'success' } }, []);
    assert.deepEqual(result.failures, ['jobs.slow: expected success, got none']);
    assert.deepEqual(result.jobs, { deploy: 'skipped', ios: 'skipped', done: 'skipped', slow: 'none' });
  });

  test('skipped is met by a job act wrote no line for: an if that is false logs at debug only', () => {
    const { runDir } = fixture({ run: run() });
    assert.equal(assertRun(runDir, { jobs: { generated: 'skipped' } }, []).ok, true);
  });

  test('a key that names no job lists the run job ids, ten at most', () => {
    const many = Array.from({ length: 12 }, (_, index) => job('c', `j${index}`, 'success'));
    const { runDir } = fixture({ run: { 'act.jsonl': lines(many) } });
    assert.deepEqual(assertRun(runDir, { jobs: { 'caller/j0': 'success' } }, []).failures, [
      "jobs.caller/j0: expected success, got none (the run's job ids: j0, j1, j2, j3, j4, j5, j6, j7, j8, j9, and 2 more)",
    ]);
    const two = fixture({ run: { 'act.jsonl': lines([job('c', 'a', 'success'), job('c', 'b', 'failure')]) } });
    assert.deepEqual(assertRun(two.runDir, { jobs: { c: 'failure' } }, []).failures, [
      "jobs.c: expected failure, got none (the run's job ids: a, b)",
    ]);
  });

  test('act.jsonl lines that are blank or not JSON are skipped, and a missing file means no jobs', () => {
    const text = `\nnot json\n${JSON.stringify(job('c', 'a', 'success'))}\n`;
    assert.equal(assertRun(fixture({ run: { 'act.jsonl': text } }).runDir, { jobs: { a: 'success' } }, []).ok, true);
    assert.deepEqual(assertRun(fixture().runDir, { jobs: { a: 'success' } }, []).failures, [
      'jobs.a: expected success, got none (the run has no jobs)',
    ]);
  });

  test('a missing artifact fails; a missing artifacts directory is empty', () => {
    const present = fixture({ run: run({ 'artifacts/other/f': 'x' }) });
    assert.deepEqual(assertRun(present.runDir, { jobs: {}, artifacts: ['build-info'] }, []).failures, [
      'artifacts.build-info: expected present, got missing',
    ]);
    assert.equal(assertRun(fixture().runDir, { jobs: {}, artifacts: [] }, []).ok, true);
  });

  test('an artifact under a run id directory is present', () => {
    const { runDir } = fixture({ run: run({ 'artifacts/1/build-info/build-info.zip': 'x', 'artifacts/loose': 'x' }) });
    assert.equal(assertRun(runDir, { jobs: {}, artifacts: ['build-info', 'loose'] }, []).ok, true);
  });

  test('a list expectation that finds no match says what the list holds', () => {
    const entries = [1, 2, 3, 4, 5].map((n) => ({ id: n }));
    const { runDir } = fixture({ run: run({ 'github-state.json': JSON.stringify({ runs: entries, pulls: entries.slice(0, 2) }) }) });
    assert.deepEqual(assertRun(runDir, { jobs: {}, github: { runs: [{ id: 9 }], pulls: [{ id: 9 }] } }, []).failures, [
      'github.runs[0]: expected {"id":9}, got {"id":1}, {"id":2}, {"id":3} and 2 more',
      'github.pulls[0]: expected {"id":9}, got {"id":1}, {"id":2}',
    ]);
  });

  test('github expectations: a missing ref, release, push and asset fail', () => {
    const { runDir } = fixture({
      run: run({ 'github-state.json': JSON.stringify({ refs: { 'tags/v1': 'a' }, releases: [{ tag: 'v1', assets: ['x'] }], pushes: [] }) }),
    });
    const result = assertRun(runDir, {
      jobs: {},
      github: {
        refs: { 'tags/v1': 'b', 'tags/v2': '<any>' },
        releases: [{ tag: 'v1', assets: ['app.aab'] }],
        pushes: [{ ref: 'refs/heads/gh-pages' }],
      },
    }, []);
    assert.deepEqual(result.failures, [
      'github.refs.tags/v1: expected "b", got "a"',
      'github.refs.tags/v2: expected "<any>", got none',
      'github.releases[0]: expected {"tag":"v1","assets":["app.aab"]}, got {"tag":"v1","assets":["x"]}',
      'github.pushes[0]: expected {"ref":"refs/heads/gh-pages"}, got none',
    ]);
  });

  test('a missing github-state.json is empty, not an error', () => {
    const result = assertRun(fixture({ run: run() }).runDir, { jobs: {}, github: { pushes: [{ ref: 'r' }], refs: { a: '<any>' } } }, []);
    assert.deepEqual(result.failures, [
      'github.pushes[0]: expected {"ref":"r"}, got none',
      'github.refs.a: expected "<any>", got none',
    ]);
  });

  test('a number in a github expectation is compared as it is', () => {
    const { runDir } = fixture({ run: run({ 'github-state.json': JSON.stringify({ refs: { a: { n: 1 }, b: 2 } }) }) });
    const result = assertRun(runDir, { jobs: {}, github: { refs: { a: 1, b: 2 } } }, []);
    assert.deepEqual(result.failures, ['github.refs.a: expected 1, got {"n":1}']);
  });

  test('a github expectation of the wrong kind of value fails', () => {
    const { runDir } = fixture({ run: run({ 'github-state.json': JSON.stringify({ refs: 'oops', pushes: { a: 1 } }) }) });
    const result = assertRun(runDir, { jobs: {}, github: { refs: { a: 'x' }, pushes: [{ a: 1 }] } }, []);
    assert.equal(result.failures.length, 2);
  });

  // fake-ota.mjs's /__state, as run.sh writes it to ota-state.json.
  const otaState = {
    ota: {
      ios: [{ updateId: 1, branch: 'internal', runtimeVersion: 'fp-ios', status: 'finished', rolloutPercentage: 100, files: 3, uploaded: 3 }],
      android: [{ updateId: 2, branch: 'internal', runtimeVersion: 'fp-android', status: 'uploading', rolloutPercentage: 100, files: 3, uploaded: 1 }],
      manifests: [{ channel: 'internal', platform: 'ios', runtimeVersion: 'fp-ios', status: 200, served: 'manifest' }],
    },
  };

  test('ota expectations: each platform\'s update and each manifest match by the fields they give, <any> included', () => {
    const { runDir } = fixture({ run: run({ 'ota-state.json': JSON.stringify(otaState) }) });
    const result = assertRun(runDir, {
      jobs: {},
      ota: {
        ios: [{ branch: 'internal', runtimeVersion: '<any>', status: 'finished' }],
        android: [{ branch: 'internal', runtimeVersion: 'fp-android' }],
        manifests: [{ channel: 'internal', platform: 'ios', status: 200, served: 'manifest' }],
      },
    }, []);
    assert.deepEqual(result.failures, []);
  });

  test('ota expectations: an unfinished update, a wrong branch and a noUpdateAvailable answer fail, saying what the state holds', () => {
    const state = structuredClone(otaState);
    state.ota.manifests = [{ channel: 'internal', platform: 'ios', runtimeVersion: 'fp-ios', status: 200, served: 'noUpdateAvailable' }];
    const { runDir } = fixture({ run: run({ 'ota-state.json': JSON.stringify(state) }) });
    const result = assertRun(runDir, {
      jobs: {},
      ota: {
        ios: [{ branch: 'beta' }],
        android: [{ status: 'finished' }],
        manifests: [{ platform: 'ios', served: 'manifest' }],
      },
    }, []);
    assert.deepEqual(result.failures, [
      `ota.ios[0]: expected {"branch":"beta"}, got ${JSON.stringify(otaState.ota.ios[0])}`,
      `ota.android[0]: expected {"status":"finished"}, got ${JSON.stringify(otaState.ota.android[0])}`,
      `ota.manifests[0]: expected {"platform":"ios","served":"manifest"}, got ${JSON.stringify(state.ota.manifests[0])}`,
    ]);
  });

  test('a missing ota-state.json, or one without the ota lists, holds nothing; no ota expectation needs none', () => {
    const missing = assertRun(fixture({ run: run() }).runDir, { jobs: {}, ota: { ios: [{ status: 'finished' }] } }, []);
    assert.deepEqual(missing.failures, ['ota.ios[0]: expected {"status":"finished"}, got none']);
    const { runDir } = fixture({ run: run({ 'ota-state.json': JSON.stringify({ ota: { ios: 'oops' } }) }) });
    assert.deepEqual(assertRun(runDir, { jobs: {}, ota: { ios: [{}], manifests: [{}] } }, []).failures, [
      'ota.ios[0]: expected {}, got none',
      'ota.manifests[0]: expected {}, got none',
    ]);
    const other = fixture({ run: run({ 'ota-state.json': JSON.stringify({ updates: [] }) }) });
    assert.deepEqual(assertRun(other.runDir, { jobs: {}, ota: { android: [{}] } }, []).failures, ['ota.android[0]: expected {}, got none']);
    assert.deepEqual(assertRun(other.runDir, { jobs: {} }, []).failures, []);
  });

  test('requests default to zero for stores, undeclared, denied, forbidden, missed and sink, and name the count', () => {
    const { runDir } = fixture({
      run: run({
        'requests.jsonl': lines([
          sink('example.com'), sink('evil.test'), { service: 'sink' },
          proxy('denied'), proxy('missed'), proxy('replayed'),
          { service: 'github', outcome: 'undeclared' },
          { service: 'github', host: 'api.github.com', method: 'POST', path: '/graphql', outcome: 'undeclared', detail: 'operation RepositoryFindRef: query RepositoryFindRef { x }' },
          { service: 'stores', host: 'api.appstoreconnect.apple.com', method: 'POST', path: '/v1', outcome: 'served' },
          { service: 'proxy', outcome: 'error' },
          { service: 'proxy', outcome: 'upstream-error' },
        ]) + '\n\nnot json\n',
      }),
    });
    const result = assertRun(runDir, { jobs: {} }, ['example.com']);
    assert.deepEqual(result.failures, [
      'requests.stores: expected 0, got 1: POST api.appstoreconnect.apple.com /v1',
      'requests.undeclared: expected 0, got 2: (no host); POST api.github.com /graphql (operation RepositoryFindRef: query RepositoryFindRef { x })',
      'requests.denied: expected 0, got 1: GET registry.npmjs.org /x',
      'requests.missed: expected 0, got 1: GET registry.npmjs.org /x (run make test-integration ARGS=--record-missing)',
      'requests.error: expected 0, got 1: (no host)',
      'requests.upstream-error: expected 0, got 1: (no host)',
      'requests.sink: expected 0, got 2: GET evil.test /; (no host)',
    ]);
  });

  test("the fake GitHub's challenge to a push fails nothing; a receive-pack or an API write it denied counts", () => {
    const github = (method, path, outcome) => ({ service: 'github', host: 'github.com', method, path, status: outcome === 'served' ? 200 : 401, outcome });
    const challenged = github('GET', '/o/r/info/refs?service=git-receive-pack', 'challenged');
    const authenticated = [challenged, github('GET', '/o/r/info/refs?service=git-receive-pack', 'served'), github('POST', '/o/r/git-receive-pack', 'served')];
    const passed = assertRun(fixture({ run: run({ 'requests.jsonl': lines(authenticated) }) }).runDir, { jobs: {} }, []);
    assert.deepEqual(passed.failures, [], 'challenged, then answered with credentials');
    const denied = assertRun(fixture({ run: run({ 'requests.jsonl': lines([challenged, github('POST', '/o/r/git-receive-pack', 'denied')]) }) }).runDir, { jobs: {} }, []);
    assert.deepEqual(denied.failures, ['requests.denied: expected 0, got 1: POST github.com /o/r/git-receive-pack']);
  });

  test('a write the fake GitHub forbade fails the scenario, naming the request and its job, unless expect.json expects that count', () => {
    const forbidden = {
      service: 'github', host: 'api.github.com', method: 'POST', path: '/repos/o/r/releases', status: 403, outcome: 'forbidden',
      job: 'caller/Publish GitHub release/Release', detail: 'caller/Publish GitHub release/Release has no contents: write',
    };
    const { runDir } = fixture({ run: run({ 'requests.jsonl': lines([forbidden]) }) });
    assert.deepEqual(assertRun(runDir, { jobs: {} }, []).failures, [
      'requests.forbidden: expected 0, got 1: POST api.github.com /repos/o/r/releases (caller/Publish GitHub release/Release has no contents: write)',
    ]);
    const expected = assertRun(runDir, { jobs: {}, requests: { forbidden: 1 } }, []);
    assert.deepEqual([expected.failures, expected.requests.forbidden], [[], 1]);
  });

  test('an answer cut short counts as an upstream-error unless a later request for the same thing was answered', () => {
    const at = (method, outcome, extra = {}) => ({ ...proxy(outcome), method, path: '/@graphql-tools%2Fdelegate', ...extra });
    const cut = (method = 'GET', extra = {}) => at(method, 'upstream-error', { reason: 'aborted', ...extra });
    // publish-badges in run 10: npm closed the connection mid-body, pnpm retried, and the retry was recorded.
    for (const outcome of ['recorded', 'recorded-earlier', 'revalidated', 'replayed', 'served']) {
      const { runDir } = fixture({ run: run({ 'requests.jsonl': lines([at('HEAD', 'recorded'), cut(), at('GET', outcome)]) }) });
      const result = assertRun(runDir, { jobs: {} }, []);
      assert.deepEqual(result.failures, [], outcome);
      assert.equal(result.requests['upstream-error'], 0, outcome);
    }
    const counted = (entries) => assertRun(fixture({ run: run({ 'requests.jsonl': lines(entries) }) }).runDir, { jobs: {} }, []);
    const one = ['requests.upstream-error: expected 0, got 1: GET registry.npmjs.org /@graphql-tools%2Fdelegate'];
    assert.deepEqual(counted([cut()]).failures, one, 'no retry at all');
    assert.deepEqual(counted([at('GET', 'recorded'), cut()]).failures, one, 'answered before the cut, not after');
    assert.deepEqual(counted([cut(), cut()]).failures, [one[0].replace('got 1', 'got 2')], 'the retry was cut short too');
    assert.deepEqual(counted([cut(), at('HEAD', 'recorded')]).failures, one, 'a HEAD is not a retry of a GET');
    assert.deepEqual(counted([cut(), at('GET', 'recorded', { path: '/other' })]).failures, one, 'another path');
    assert.deepEqual(counted([cut(), at('GET', 'recorded', { host: 'registry.yarnpkg.com' })]).failures, one, 'another host');
    assert.deepEqual(counted([cut(), at('GET', 'missed')]).failures.length, 2, 'a retry that missed got no answer');
    const failedUpstream = [
      cut('GET', { status: 502, reason: 'ECONNREFUSED after 3 tries' }),
      at('GET', 'upstream-error', { status: 503, from: 'https://registry.npmjs.org/x' }),
      at('GET', 'recorded'),
    ];
    assert.equal(counted(failedUpstream).requests['upstream-error'], 2, 'a 5xx or an unreachable upstream counts even when a retry got through');
  });

  test('a requests count compares with a number or >=N, and a missing file counts zero', () => {
    const { runDir } = fixture({ run: run({ 'requests.jsonl': lines([proxy('replayed'), proxy('replayed')]) }) });
    assert.deepEqual(assertRun(runDir, { jobs: {}, requests: { proxy: 3, llm: '>=1' } }, []).failures, [
      'requests.proxy: expected 3, got 2: GET registry.npmjs.org /x',
      'requests.llm: expected >=1, got 0',
    ]);
    assert.equal(assertRun(runDir, { jobs: {}, requests: { proxy: '>=2' } }, []).ok, true);
    assert.equal(assertRun(fixture().runDir, { jobs: {} }, []).ok, true);
  });
});

describe('naming requests and jobs', () => {
  test('a count failure names five distinct requests and how many more', () => {
    const many = Array.from({ length: 8 }, (_, index) => ({ service: 'stores', host: 'h', method: 'GET', path: `/${index % 7}` }));
    const { runDir } = fixture({ run: run({ 'requests.jsonl': lines(many) }) });
    assert.deepEqual(assertRun(runDir, { jobs: {} }, []).failures, [
      'requests.stores: expected 0, got 8: GET h /0; GET h /1; GET h /2; GET h /3; GET h /4; and 2 more',
    ]);
  });

  test('a job id act ran under two paths is ambiguous unless the expectation names its trimmed path', () => {
    const { runDir } = fixture({
      run: {
        'act.jsonl': lines([
          { job: 'Push iOS listing/Publish store/Store ', jobID: 'lane', jobResult: 'success' },
          { job: 'Push Android listing/Publish store/Store', jobID: 'lane', msg: 'started' },
        ]),
      },
    });
    const result = assertRun(runDir, { jobs: { lane: 'success' } }, []);
    assert.deepEqual(result.failures, [
      'jobs.lane: act ran job id lane as Push iOS listing/Publish store/Store and Push Android listing/Publish store/Store; name the job by one of those paths',
    ]);
    assert.deepEqual(result.jobs, {
      'Push iOS listing/Publish store/Store': 'success',
      'Push Android listing/Publish store/Store': 'none',
    });
    const named = { 'Push iOS listing/Publish store/Store': 'success', 'Push Android listing/Publish store/Store': 'failure' };
    assert.deepEqual(assertRun(runDir, { jobs: named }, []).failures, [
      'jobs.Push Android listing/Publish store/Store: expected failure, got none',
    ]);
  });
});

describe('declared jobs', () => {
  const declared = JSON.stringify({
    ids: ['prepare', 'lane', 'seed', 'listing', 'store'],
    names: ['Store', 'prepare', 'lane', 'Seed', 'Push iOS listing', 'Publish store'],
  });

  test('a key that names no declared job fails naming the declared ids, even for skipped', () => {
    const { runDir } = fixture({ run: run({ 'declared-jobs.json': declared }) });
    assert.deepEqual(assertRun(runDir, { jobs: { preparex: 'skipped', 'A/B/Stor': 'skipped' } }, []).failures, [
      'jobs.preparex: the caller declares no job preparex; it has: prepare, lane, seed, listing, store',
      'jobs.A/B/Stor: the caller declares no job A, which the path names; it has: Store, prepare, lane, Seed, Push iOS listing, Publish store',
    ]);
  });

  test('a path is checked segment by segment: a wrong segment before the last fails as unknown, whatever result it expects', () => {
    const { runDir } = fixture({ run: run({ 'declared-jobs.json': declared }) });
    const jobs = { 'Push iOs listing/Publish store/Store': 'skipped', 'Push iOS listing/Nonsense/Store': 'success', 'Push iOS listing/Publish store/Store ': 'skipped' };
    assert.deepEqual(assertRun(runDir, { jobs }, []).failures, [
      'jobs.Push iOs listing/Publish store/Store: the caller declares no job Push iOs listing, which the path names; it has: Store, prepare, lane, Seed, Push iOS listing, Publish store',
      'jobs.Push iOS listing/Nonsense/Store: the caller declares no job Nonsense, which the path names; it has: Store, prepare, lane, Seed, Push iOS listing, Publish store',
      'jobs.Push iOS listing/Publish store/Store : the caller declares no job Store , which the path names; it has: Store, prepare, lane, Seed, Push iOS listing, Publish store',
    ]);
  });

  test('a bare declared name passes as a key: act names a job the caller runs itself by its name, one segment', () => {
    const { runDir } = fixture({ run: run({ 'declared-jobs.json': declared }) });
    assert.deepEqual(assertRun(runDir, { jobs: { Seed: 'skipped', 'Push iOS listing': 'skipped' } }, []).failures, []);
  });

  test('a declared id, a path whose every segment is a declared name or id, and an unwritten skip pass', () => {
    const { runDir } = fixture({ run: run({ 'declared-jobs.json': declared }) });
    const jobs = { prepare: 'success', seed: 'skipped', 'Push iOS listing/Publish store/Store': 'skipped', 'listing/store/lane': 'skipped' };
    assert.deepEqual(assertRun(runDir, { jobs }, []).failures, []);
  });

  test('a name declared as an expression is each quoted name in it: a segment or a bare key naming one passes, any other fails', () => {
    // publish-store-listing.yml names its jobs by the direction input, so the
    // name act runs a job under is only known at run time.
    const expression = JSON.stringify({
      ids: ['listing', 'ios', 'store'],
      names: ["${{ inputs.direction == 'pull' && 'Pull iOS listing' || 'Push iOS listing' }}", 'Publish store', 'Store', "${{ format('it''s {0}', 'x') }}"],
    });
    const { runDir } = fixture({ run: run({ 'declared-jobs.json': expression }) });
    const jobs = { 'Push iOS listing/Publish store/Store': 'skipped', 'Pull iOS listing': 'skipped', "it's {0}": 'skipped', 'Push iOS listin/Publish store/Store': 'skipped', 'inputs.direction': 'skipped' };
    assert.deepEqual(assertRun(runDir, { jobs }, []).failures, [
      "jobs.Push iOS listin/Publish store/Store: the caller declares no job Push iOS listin, which the path names; it has: ${{ inputs.direction == 'pull' && 'Pull iOS listing' || 'Push iOS listing' }}, Publish store, Store, ${{ format('it''s {0}', 'x') }}",
      'jobs.inputs.direction: the caller declares no job inputs.direction; it has: listing, ios, store',
    ]);
  });

  test('without declared-jobs.json an unknown skipped key still passes, as before', () => {
    const { runDir } = fixture({ run: run() });
    assert.deepEqual(assertRun(runDir, { jobs: { nothing: 'skipped' } }, []).failures, []);
  });

  test('a declared-jobs.json of the wrong shape is an error', () => {
    for (const text of ['[]', '{"ids": []}', '{"ids": [], "names": {}}']) {
      const { runDir } = fixture({ run: run({ 'declared-jobs.json': text }) });
      assert.throws(() => assertRun(runDir, { jobs: {} }, []), /declared-jobs\.json: must be \{"ids"/);
    }
  });
});

describe('errors', () => {
  const error = (name, jobID, arg) => ({ job: name, jobID, command: 'error', arg, level: 'info', msg: arg });
  const errorRun = (extra = {}) =>
    run({
      'act.jsonl': lines([
        job('c', 'prepare', 'success'),
        { job: 'caller/Check ', jobID: 'check', jobResult: 'failure' },
        error('caller/Check ', 'check', '2 pinned versions are older than their limit while a newer release exists: a, b'),
        error('caller/Check', 'check', 'another line'),
        { job: 'caller/Check', jobID: 'check', command: 'error', arg: 7 },
        error('Push iOS listing/Publish store/Store', 'lane', 'the iOS lane broke'),
        error('Push Android listing/Publish store/Store', 'lane', 'the Android lane broke'),
      ]),
      ...extra,
    });

  test("the text present in one of the job's error lines holds, by its id or its trimmed path", () => {
    const { runDir } = fixture({ run: errorRun() });
    const errors = {
      check: ['pinned versions are older than their limit while a newer release exists', 'another'],
      'Push iOS listing/Publish store/Store': ['iOS lane'],
    };
    assert.deepEqual(assertRun(runDir, { jobs: {}, errors }, []).failures, []);
  });

  test('a text missing fails naming the job, the text and the lines it has; a job with none says none and lists the run', () => {
    const { runDir } = fixture({ run: errorRun() });
    const errors = { check: ['crashed'], 'Push Android listing/Publish store/Store': ['iOS lane'], prepare: ['x'], missing: ['y'] };
    assert.deepEqual(assertRun(runDir, { jobs: {}, errors }, []).failures, [
      'errors.check: expected an error containing "crashed", got "2 pinned versions are older than their limit while a newer release exists: a, b", "another line"',
      'errors.Push Android listing/Publish store/Store: expected an error containing "iOS lane", got "the Android lane broke"',
      'errors.prepare: expected an error containing "x", got none',
      'errors.missing: expected an error containing "y", got none (the run\'s job ids: prepare, check, lane)',
    ]);
  });

  test('a job id act ran under two paths is ambiguous; an unknown job key fails as an unknown jobs key does', () => {
    const { runDir } = fixture({ run: errorRun({ 'declared-jobs.json': JSON.stringify({ ids: ['check', 'lane'], names: ['Check', 'Store'] }) }) });
    assert.deepEqual(assertRun(runDir, { jobs: {}, errors: { lane: ['broke'], checkx: ['x'], 'caller/Check': ['y'] } }, []).failures, [
      'errors.lane: act ran job id lane as Push iOS listing/Publish store/Store and Push Android listing/Publish store/Store; name the job by one of those paths',
      'errors.checkx: the caller declares no job checkx; it has: check, lane',
      'errors.caller/Check: the caller declares no job caller, which the path names; it has: Check, Store',
    ]);
  });

  test('errors must be an object of lists of texts', () => {
    for (const errors of [[], 'x', { check: 'x' }, { check: [''] }, { check: [1] }]) {
      const { runDir, scenarioDir } = fixture({ run: run(), scenario: { 'expect.json': JSON.stringify({ jobs: {}, errors }) } });
      const out = { stdout: '', stderr: '' };
      const io = { stdout: { write: (text) => (out.stdout += text) }, stderr: { write: (text) => (out.stderr += text) } };
      assert.equal(main([runDir, scenarioDir], io), 2, JSON.stringify(errors));
      assert.match(out.stderr, /"errors" must be an object|errors\.check must be a list of texts/, JSON.stringify(errors));
    }
  });
});

describe('main', () => {
  const io = () => {
    const out = { stdout: '', stderr: '' };
    return { out, io: { stdout: { write: (text) => (out.stdout += text) }, stderr: { write: (text) => (out.stderr += text) } } };
  };
  const scenarioFiles = (expect, extra = {}) => ({ 'expect.json': JSON.stringify(expect), ...extra });

  test('a passing scenario exits 0 and writes verdict.json', () => {
    const { runDir, scenarioDir } = fixture({
      run: run({ 'requests.jsonl': lines([sink('example.com')]) }),
      scenario: scenarioFiles({ jobs: { prepare: 'success' } }, { 'sink-allowed': ' example.com\r\n\n' }),
    });
    const { out, io: fakes } = io();
    assert.equal(main([runDir, scenarioDir], fakes), 0);
    assert.equal(JSON.parse(readFileSync(path.join(runDir, 'verdict.json'), 'utf8')).ok, true);
    assert.match(out.stdout, /passed/);
  });

  test('a failed expectation exits 1, prints each failure and writes verdict.json', () => {
    const { runDir, scenarioDir } = fixture({
      run: run({ 'requests.jsonl': lines([sink('example.com')]) }),
      scenario: scenarioFiles({ jobs: { prepare: 'failure' } }),
    });
    const { out, io: fakes } = io();
    assert.equal(main([runDir, scenarioDir], fakes), 1);
    assert.match(out.stderr, /jobs\.prepare: expected failure, got success/);
    assert.match(out.stderr, /requests\.sink: expected 0, got 1/);
    const verdict = JSON.parse(readFileSync(path.join(runDir, 'verdict.json'), 'utf8'));
    assert.equal(verdict.ok, false);
    assert.equal(verdict.failures.length, 2);
  });

  test('an unparsable ota-state.json exits 2', () => {
    const { runDir, scenarioDir } = fixture({
      run: run({ 'ota-state.json': '{oops' }),
      scenario: scenarioFiles({ jobs: {}, ota: { ios: [] } }),
    });
    const { out, io: fakes } = io();
    assert.equal(main([runDir, scenarioDir], fakes), 2);
    assert.match(out.stderr, /cannot read .*ota-state\.json/);
  });

  test('an unparsable github-state.json exits 2', () => {
    const { runDir, scenarioDir } = fixture({
      run: run({ 'github-state.json': '{oops' }),
      scenario: scenarioFiles({ jobs: {} }),
    });
    const { out, io: fakes } = io();
    assert.equal(main([runDir, scenarioDir], fakes), 2);
    assert.match(out.stderr, /cannot read .*github-state\.json/);
  });

  test('usage errors exit 2', () => {
    const { out, io: fakes } = io();
    assert.equal(main([], fakes), 2);
    assert.equal(main(['a', 'b', 'c'], fakes), 2);
    assert.equal(main(['--nope'], fakes), 2);
    assert.match(out.stderr, new RegExp(USAGE.slice(0, 20)));
  });

  test('an unreadable or invalid expect.json exits 2 and writes no verdict', () => {
    const cases = [
      undefined,
      'not json',
      '[]',
      '{}',
      '{"jobs":[]}',
      '{"jobs":{"a":"flaky"}}',
      '{"jobs":{},"extra":1}',
      '{"jobs":{},"artifacts":"x"}',
      '{"jobs":{},"github":[]}',
      '{"jobs":{},"ota":[]}',
      '{"jobs":{},"ota":{"web":[]}}',
      '{"jobs":{},"ota":{"ios":{"branch":"internal"}}}',
      '{"jobs":{},"requests":{"a":"lots"}}',
      '{"jobs":{},"requests":{"a":-1}}',
      '{"jobs":{},"requests":[]}',
    ];
    for (const text of cases) {
      const { runDir, scenarioDir } = fixture({ run: run(), scenario: text === undefined ? {} : { 'expect.json': text } });
      const { out, io: fakes } = io();
      assert.equal(main([runDir, scenarioDir], fakes), 2, String(text));
      assert.match(out.stderr, /assert-run: /);
      assert.throws(() => readFileSync(path.join(runDir, 'verdict.json')));
    }
  });

  test('the harness\'s own fields are accepted and ignored, and any other unknown field is still rejected', () => {
    const harness = { set: { A: '1' }, timeoutSeconds: 60, stallSeconds: 600, jobTimeoutSeconds: { '*': 60 }, needs: ['x'], repository: 'x/y' };
    const ok = fixture({ run: run(), scenario: scenarioFiles({ jobs: {}, ...harness }) });
    const { out, io: fakes } = io();
    assert.equal(main([ok.runDir, ok.scenarioDir], fakes), 0, out.stderr);
    const bad = fixture({ run: run(), scenario: scenarioFiles({ jobs: {}, ...harness, extra: 1 }) });
    const { out: failed, io: other } = io();
    assert.equal(main([bad.runDir, bad.scenarioDir], other), 2);
    assert.match(failed.stderr, /unknown field extra \(fields: /);
  });

  test('run as a program, the exit status is the verdict', () => {
    const { runDir, scenarioDir } = fixture({ run: run(), scenario: scenarioFiles({ jobs: { prepare: 'failure' } }) });
    const program = path.join(import.meta.dirname, '..', 'scripts', 'integration', 'assert-run.mjs');
    const result = spawnSync(process.execPath, [program, runDir, scenarioDir], { encoding: 'utf8' });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /jobs\.prepare: expected failure, got success/);
  });
});
