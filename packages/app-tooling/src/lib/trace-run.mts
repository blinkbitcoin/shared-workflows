// Where a GitHub Actions run spent its time, from what the REST API says about
// it: the arguments `trace-run` takes, the jobs and steps turned into
// durations, the critical path, the `trace:` phase lines of the job logs, and
// the text and JSON the program prints. Everything here is pure; the program in
// bin/trace-run.mts fetches through `gh` and hands the answers in.

/** An argument the program cannot use: it prints the usage and exits 2. */
export class UsageError extends Error {}

/** A fetch that failed or answered something unreadable: the program exits 1. */
export class TraceError extends Error {}

/** A run, and which attempt of it when one is named. */
export interface RunRef {
  repository: string;
  runId: string;
  attempt?: number;
}

/** The command line, parsed. */
export interface Options {
  target: RunRef;
  compare: RunRef | undefined;
  logs: boolean;
  top: number;
  sort: string;
  attempt?: number;
  json?: string;
}

/** As much of a step of the REST API as is read. */
export interface ApiStep {
  name: string;
  conclusion?: string | null;
  started_at?: string | null;
  completed_at?: string | null;
}

/** As much of a job of the REST API as is read. */
export interface ApiJob extends ApiStep {
  id: number;
  created_at: string;
  runner_name?: string | null;
  labels?: string[];
  steps?: ApiStep[];
}

/** As much of a run of the REST API as is read. */
export interface ApiRun {
  id: number;
  name: string;
  html_url: string;
  head_sha: string;
  path: string;
  run_attempt?: number;
}

/** One `trace:` phase and how long it took, in seconds. */
export interface Phase {
  name: string;
  s: number;
}

/** A Phase with when its line was written, in milliseconds since the epoch. */
export interface TracePhase extends Phase {
  at: number;
}

export interface Step {
  name: string;
  conclusion: string;
  started: number | null;
  s: number | null;
  phases: Phase[];
}

export interface Job {
  id: number;
  name: string;
  conclusion: string;
  runner: string | null;
  created: number;
  started: number | null;
  completed: number | null;
  end: number | null;
  queue_s: number;
  run_s: number | null;
  phases: Phase[];
  steps: Step[];
}

export interface Report {
  run: {
    id: number;
    name: string;
    repository: string;
    attempt: number;
    url: string;
    sha: string;
    workflow: string;
  };
  start: number | null;
  running: boolean;
  wall_s: number | null;
  jobs: Job[];
  critical_path: Job[];
}

export interface SlowStep {
  job: string;
  step: string;
  s: number;
  conclusion: string;
}

export interface ComparisonRow {
  name: string;
  this_s: number | null;
  other_s: number | null;
  change_s: number | null;
}

/** The tree `--json` writes. */
export interface TraceJson {
  run: Report['run'] & { wall_s: number | null; running: boolean };
  jobs: (Pick<Job, 'name' | 'queue_s' | 'run_s' | 'conclusion' | 'runner' | 'phases'> & {
    started_at: string | null;
    completed_at: string | null;
    steps: Pick<Step, 'name' | 's' | 'conclusion' | 'phases'>[];
  })[];
  critical_path: Pick<Job, 'name' | 'queue_s' | 'run_s'>[];
  slowest: SlowStep[];
  comparison?: ComparisonRow[];
}

/** The two times of a job that the critical path reads. */
interface Timed {
  started: number | null;
  end: number | null;
}

export const USAGE =
  'usage: trace-run <run URL | owner/repository run-id> [--attempt N] [--logs] [--top N] [--sort end|run] ' +
  '[--json FILE] [--compare <run URL | run-id | owner/repository run-id>]';

/** How many steps the slowest-steps table, and rows the comparison, show unless `--top` says. */
export const TOP_DEFAULT = 15;

/** The orders the jobs table takes: when each job finished, or its run time, longest first. */
export const SORTS = ['end', 'run'];

const RUN_URL = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/actions\/runs\/(\d+)(?:\/attempts\/(\d+))?(?:[/?#].*)?$/;
const REPOSITORY = /^[\w.-]+\/[\w.-]+$/;
const RUN_ID = /^\d+$/;

/** A run's URL as `{ repository, runId, attempt }`, the attempt only when the URL names one; null otherwise. */
export function parseRunUrl(text: string): RunRef | null {
  const match = RUN_URL.exec(text);
  if (!match) return null;
  const ref: RunRef = { repository: `${match[1]}/${match[2]}`, runId: match[3] as string };
  if (match[4]) ref.attempt = Number(match[4]);
  return ref;
}

/**
 * The run the words name: a run URL, `owner/repository run-id`, or - when
 * `repository` is given, for `--compare` - a bare run id in that repository.
 */
export function runRef(words: string[], repository?: string): RunRef {
  if (words.length === 1) {
    const [word] = words as [string];
    const ref = parseRunUrl(word);
    if (ref) return ref;
    if (repository && RUN_ID.test(word)) return { repository, runId: word };
  } else if (words.length === 2) {
    const [name, runId] = words as [string, string];
    if (REPOSITORY.test(name) && RUN_ID.test(runId)) return { repository: name, runId };
  }
  throw new UsageError(`not a run: ${words.join(' ')} (give a run URL, or owner/repository and a run id)`);
}

function positiveInteger(flag: string, value: string): number {
  if (!/^[1-9]\d*$/.test(value)) throw new UsageError(`${flag} takes a whole number from 1, got "${value}"`);
  return Number(value);
}

/** The command line as `{ target, compare, attempt, logs, top, sort, json }`; a UsageError when it does not parse. */
export function parseArgs(argv: string[]): Options {
  const options: Omit<Options, 'target' | 'compare'> = { logs: false, top: TOP_DEFAULT, sort: 'end' };
  const positional: string[] = [];
  let compareWords: string[] | undefined;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] as string;
    if (arg === '--logs') {
      options.logs = true;
      continue;
    }
    if (!['--attempt', '--top', '--sort', '--json', '--compare'].includes(arg)) {
      if (arg.startsWith('-')) throw new UsageError(`unknown option ${arg}`);
      positional.push(arg);
      continue;
    }
    const value = argv[++i];
    if (value === undefined) throw new UsageError(`${arg} needs a value`);
    if (arg === '--attempt') options.attempt = positiveInteger(arg, value);
    else if (arg === '--top') options.top = positiveInteger(arg, value);
    else if (arg === '--json') options.json = value;
    else if (arg === '--sort') {
      if (!SORTS.includes(value)) throw new UsageError(`--sort takes ${SORTS.join(' or ')}, got "${value}"`);
      options.sort = value;
    } else if (REPOSITORY.test(value) && RUN_ID.test(argv[i + 1] ?? '')) {
      compareWords = [value, argv[++i] as string];
    } else {
      compareWords = [value];
    }
  }
  if (positional.length === 0) throw new UsageError('name a run: its URL, or owner/repository and a run id');
  const target = runRef(positional);
  if (options.attempt !== undefined) target.attempt = options.attempt;
  const compare = compareWords ? runRef(compareWords, target.repository) : undefined;
  return { ...options, target, compare };
}

/**
 * Every JSON value in `text`, in order. `gh api --paginate` prints one value
 * per page with nothing between them (`{...}{...}`), which no single
 * `JSON.parse` reads; `--slurp` would wrap them in an array, but only from gh
 * 2.48, and the reader's gh is whatever they installed.
 */
export function parseJsonStream(text: string): unknown[] {
  const values: unknown[] = [];
  let depth = 0;
  let start = 0;
  let inString = false;
  let escaped = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
    } else if (char === '"') {
      inString = true;
    } else if (char === '{' || char === '[') {
      if (depth === 0) start = i;
      depth++;
    } else if (char === '}' || char === ']') {
      depth--;
      if (depth === 0) values.push(parseValue(text.slice(start, i + 1)));
    }
  }
  if (depth !== 0 || inString) throw new TraceError('gh answered JSON that stops part-way through a value');
  return values;
}

function parseValue(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new TraceError(`gh answered something that is not JSON: ${(error as Error).message}`);
  }
}

/** Names made unique in order: the second `build` is `build [2]`, so matrix jobs and repeated steps keep their own rows. */
export function uniqueNames(names: string[]): string[] {
  const seen = new Map<string, number>();
  return names.map((name) => {
    const count = (seen.get(name) ?? 0) + 1;
    seen.set(name, count);
    return count === 1 ? name : `${name} [${count}]`;
  });
}

const time = (iso: string | null | undefined) => (iso ? Date.parse(iso) : null);
const seconds = (from: number, to: number) => Math.max(0, (to - from) / 1000);
const state = (item: ApiStep) => item.conclusion ?? (item.started_at ? 'running' : 'queued');

/** The latest-ending of `jobs`, or undefined when there are none. */
const lastToEnd = <J extends Timed>(jobs: J[]) =>
  jobs.reduce<J | undefined>(
    (latest, job) => (latest === undefined || (job.end as number) > (latest.end as number) ? job : latest),
    undefined,
  );

/**
 * The chain of jobs that decided when the run finished: the job that ended
 * last, then the job that ended last before it started, and so on back. It is
 * read from the timestamps alone; the workflow file and its `needs:` are not.
 */
export function criticalPath<J extends Timed>(jobs: J[]): J[] {
  const ran = jobs.filter((job) => job.started !== null);
  const path: J[] = [];
  let current = lastToEnd(ran);
  while (current) {
    path.unshift(current);
    const { started } = current;
    current = lastToEnd(ran.filter((job) => !path.includes(job) && (job.end as number) <= (started as number)));
  }
  return path;
}

/**
 * The run as durations: each job's queue time (created to started) and run time
 * (started to completed), each step's time, the wall clock (first job created
 * to last job finished) and the critical path. A job or step still going is
 * measured up to `now`, in milliseconds since the epoch.
 */
export function analyse(run: ApiRun & { repository: string; attempt: number }, rawJobs: ApiJob[], now: number): Report {
  const jobNames = uniqueNames(rawJobs.map((job) => job.name));
  const jobs: Job[] = rawJobs.map((job, index) => {
    const created = time(job.created_at) as number;
    const started = time(job.started_at);
    const completed = time(job.completed_at);
    const end = started === null ? null : (completed ?? now);
    const stepNames = uniqueNames((job.steps ?? []).map((step) => step.name));
    return {
      id: job.id,
      name: jobNames[index] as string,
      conclusion: state(job),
      runner: job.runner_name || (job.labels ?? []).join(', ') || null,
      created,
      started,
      completed,
      end,
      queue_s: seconds(created, started ?? now),
      run_s: started === null ? null : seconds(started, end as number),
      phases: [],
      steps: (job.steps ?? []).map((step, number) => {
        const stepStarted = time(step.started_at);
        return {
          name: stepNames[number] as string,
          conclusion: state(step),
          started: stepStarted,
          s: stepStarted === null ? null : seconds(stepStarted, time(step.completed_at) ?? now),
          phases: [],
        };
      }),
    };
  });
  const running = jobs.some((job) => job.completed === null);
  const start = jobs.length === 0 ? null : Math.min(...jobs.map((job) => job.created));
  const finish = running ? now : Math.max(...jobs.map((job) => job.completed as number));
  return {
    run: {
      id: run.id,
      name: run.name,
      repository: run.repository,
      attempt: run.attempt,
      url: run.html_url,
      sha: run.head_sha,
      workflow: run.path,
    },
    start,
    running,
    wall_s: start === null ? null : seconds(start, finish),
    jobs,
    critical_path: criticalPath(jobs),
  };
}

const LOG_LINE = /^\uFEFF?(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z) (.*)$/;
const TRACE_LINE = /^trace: (.+) ([0-9]+(\.[0-9])?)s$/;
// Colour codes (ESC [ ... letter) first, then any other control character, so
// nothing a log carries reaches the reader's terminal.
const ESCAPE = String.fromCharCode(27);
const ESCAPE_SEQUENCE = new RegExp(`${ESCAPE}\\[[0-9;?]*[ -/]*[@-~]`, 'g');
// U+0000 to U+001F and U+007F: the control characters without the C1 block.
const CONTROL = /(?![\u0080-\u009f])\p{Cc}/gu;

/**
 * The `trace: <phase> <seconds>s` lines of a job log, each with the time it was
 * written. A log line is an ISO timestamp, a space, then the text; the line is
 * what our scripts print as they close a log group.
 */
export function tracePhases(log: string): TracePhase[] {
  const phases: TracePhase[] = [];
  for (const line of log.split('\n')) {
    const stamped = LOG_LINE.exec(line.replace(ESCAPE_SEQUENCE, '').replace(CONTROL, ''));
    const trace = stamped && TRACE_LINE.exec(stamped[2] as string);
    if (trace) phases.push({ at: Date.parse(stamped[1] as string), name: trace[1] as string, s: Number(trace[2]) });
  }
  return phases;
}

/**
 * Files each phase under the step that was running when its line was written:
 * the last step to start at or before it (the API keeps whole seconds, so a
 * step's start is its second). A phase before every step stays on the job.
 */
export function attachPhases<J extends { phases: Phase[]; steps: { started: number | null; phases: Phase[] }[] }>(
  job: J,
  phases: TracePhase[],
): J {
  for (const { at, name, s } of phases) {
    const step = job.steps.filter((candidate) => candidate.started !== null && candidate.started <= at).at(-1);
    (step ?? job).phases.push({ name, s });
  }
  return job;
}

/** Every step that started, slowest first, with its job; the first `top` of them. */
export function slowestSteps(report: Pick<Report, 'jobs'>, top: number): SlowStep[] {
  const steps = report.jobs.flatMap((job) =>
    job.steps
      .filter((step) => step.s !== null)
      .map((step) => ({ job: job.name, step: step.name, s: step.s as number, conclusion: step.conclusion })),
  );
  return steps.toSorted((a, b) => b.s - a.s).slice(0, top);
}

/** A duration for a reader: 0.9s, 42s, 4m 12s, 1h 02m; `-` when there is none. */
export function formatDuration(s: number | null): string {
  if (s === null) return '-';
  const tenths = Math.round(s * 10) / 10;
  if (tenths < 60) return `${tenths}s`;
  const whole = Math.round(s);
  if (whole < 3600) return `${Math.floor(whole / 60)}m ${String(whole % 60).padStart(2, '0')}s`;
  return `${Math.floor(whole / 3600)}h ${String(Math.floor((whole % 3600) / 60)).padStart(2, '0')}m`;
}

/** A change in duration, signed: +1m 02s, -30s, 0s; `-` when either side is missing. */
export function formatChange(s: number | null): string {
  if (s === null) return '-';
  const sign = s > 0 ? '+' : s < 0 ? '-' : '';
  return `${sign}${formatDuration(Math.abs(s))}`;
}

/** Rows as aligned text lines, two spaces in, `align` one `l` or `r` per column. */
export function table(headers: string[], rows: string[][], align: string): string[] {
  const widths = headers.map((header, column) =>
    Math.max(header.length, ...rows.map((row) => (row[column] as string).length)),
  );
  const line = (cells: string[]) =>
    `  ${cells.map((cell, column) => (align[column] === 'r' ? cell.padStart(widths[column] as number) : cell.padEnd(widths[column] as number))).join('  ')}`.trimEnd();
  return [line(headers), ...rows.map(line)];
}

const at = (report: Report, ms: number | null) =>
  ms === null ? '-' : `+${formatDuration(seconds(report.start as number, ms))}`;
const LAST = Number.MAX_SAFE_INTEGER;

function sortedJobs(jobs: Job[], sort: string) {
  // A job that has not started has neither: it goes last either way.
  const key = sort === 'run' ? (job: Job) => -(job.run_s ?? -1) : (job: Job) => job.end ?? LAST;
  return [...jobs].toSorted((a, b) => key(a) - key(b));
}

/** The text report: the run, its jobs, the slowest steps, the critical path and, with `logs`, the phases. */
export function renderReport(
  report: Report,
  { top = TOP_DEFAULT, sort = 'end', logs = false }: { top?: number; sort?: string; logs?: boolean } = {},
): string[] {
  const { run } = report;
  const lines = [
    `${run.name} #${run.id}, attempt ${run.attempt}, ${run.repository}`,
    run.url,
    `commit ${run.sha.slice(0, 7)}, ${run.workflow}`,
    `wall clock ${formatDuration(report.wall_s)}, from the first job created to the last job finished` +
      (report.running ? ' (still running: measured up to now)' : ''),
    '',
    sort === 'run' ? 'Jobs, longest run first' : 'Jobs, in the order they finished',
    ...table(
      ['Job', 'Queue', 'Run', 'Ends at', 'Result', 'Runner'],
      sortedJobs(report.jobs, sort).map((job) => [
        job.name,
        formatDuration(job.queue_s),
        formatDuration(job.run_s),
        at(report, job.end),
        job.conclusion,
        job.runner ?? '-',
      ]),
      'lrrrll',
    ),
    '',
    `Slowest steps (top ${top})`,
    ...table(
      ['Job / step', 'Time', 'Result'],
      slowestSteps(report, top).map((step) => [`${step.job} / ${step.step}`, formatDuration(step.s), step.conclusion]),
      'lrl',
    ),
    '',
    'Critical path: each job follows the job that finished last before it started',
    '(read from the timestamps; the workflow file and its needs: are not read)',
    ...table(
      ['Job', 'Queue', 'Run', 'Ends at'],
      report.critical_path.map((job) => [
        job.name,
        formatDuration(job.queue_s),
        formatDuration(job.run_s),
        at(report, job.end),
      ]),
      'lrrr',
    ),
  ];
  if (logs) lines.push('', 'Phases, from the trace: lines in the job logs', ...renderPhases(report));
  return lines;
}

function renderPhases(report: Report) {
  const lines: string[] = [];
  for (const job of report.jobs) {
    const owners = [{ title: `${job.name} (before its first step)`, phases: job.phases }].concat(
      job.steps.map((step) => ({ title: `${job.name} / ${step.name}`, phases: step.phases })),
    );
    for (const { title, phases } of owners.filter((owner) => owner.phases.length > 0)) {
      lines.push(
        `  ${title}`,
        ...table(
          ['Phase', 'Time'],
          phases.map((phase) => [phase.name, formatDuration(phase.s)]),
          'lr',
        )
          .slice(1)
          .map((line) => `  ${line}`),
      );
    }
  }
  return lines.length > 0 ? lines : ['  none: no job log has a trace: line'];
}

function durations(report: Report) {
  const map = new Map<string, number | null>([['wall clock', report.wall_s]]);
  for (const job of report.jobs) {
    map.set(job.name, job.run_s);
    for (const step of job.steps) map.set(`${job.name} / ${step.name}`, step.s);
  }
  return map;
}

/**
 * The two runs side by side: the wall clock, each job's run time by job name
 * and each step's time by job and step name, with the change from `other` to
 * `report`, the largest increase first and the rows one run lacks last.
 */
export function compareReports(report: Report, other: Report): ComparisonRow[] {
  const mine = durations(report);
  const theirs = durations(other);
  const rows = [...new Set([...mine.keys(), ...theirs.keys()])].map((name) => {
    const this_s = mine.get(name) ?? null;
    const other_s = theirs.get(name) ?? null;
    return { name, this_s, other_s, change_s: this_s === null || other_s === null ? null : this_s - other_s };
  });
  const rank = (row: ComparisonRow) => row.change_s ?? -Number.MAX_VALUE;
  return rows.toSorted((a, b) => rank(b) - rank(a));
}

/** The comparison as text, its first `top` rows. */
export function renderComparison(rows: ComparisonRow[], report: Report, other: Report, top = TOP_DEFAULT): string[] {
  return [
    '',
    `Compared with run #${other.run.id} (${other.run.url}), largest increase first (top ${top})`,
    ...table(
      ['Job / step', `#${report.run.id}`, `#${other.run.id}`, 'Change'],
      rows
        .slice(0, top)
        .map((row) => [row.name, formatDuration(row.this_s), formatDuration(row.other_s), formatChange(row.change_s)]),
      'lrrr',
    ),
  ];
}

const iso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString());

/**
 * The whole tree as one JSON-ready object, for `--json`.
 */
export function toJson(
  report: Report,
  { top = TOP_DEFAULT, comparison }: { top?: number; comparison?: ComparisonRow[] } = {},
): TraceJson {
  const tree: TraceJson = {
    run: { ...report.run, wall_s: report.wall_s, running: report.running },
    jobs: report.jobs.map((job) => ({
      name: job.name,
      queue_s: job.queue_s,
      run_s: job.run_s,
      conclusion: job.conclusion,
      runner: job.runner,
      started_at: iso(job.started),
      completed_at: iso(job.completed),
      phases: job.phases,
      steps: job.steps.map((step) => ({
        name: step.name,
        s: step.s,
        conclusion: step.conclusion,
        phases: step.phases,
      })),
    })),
    critical_path: report.critical_path.map((job) => ({ name: job.name, queue_s: job.queue_s, run_s: job.run_s })),
    slowest: slowestSteps(report, top),
  };
  if (comparison) tree.comparison = comparison;
  return tree;
}
