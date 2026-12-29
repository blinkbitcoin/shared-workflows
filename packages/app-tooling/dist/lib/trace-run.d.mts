/** An argument the program cannot use: it prints the usage and exits 2. */
export declare class UsageError extends Error {
}
/** A fetch that failed or answered something unreadable: the program exits 1. */
export declare class TraceError extends Error {
}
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
    run: Report['run'] & {
        wall_s: number | null;
        running: boolean;
    };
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
export declare const USAGE: string;
/** How many steps the slowest-steps table, and rows the comparison, show unless `--top` says. */
export declare const TOP_DEFAULT = 15;
/** The orders the jobs table takes: when each job finished, or its run time, longest first. */
export declare const SORTS: string[];
/** A run's URL as `{ repository, runId, attempt }`, the attempt only when the URL names one; null otherwise. */
export declare function parseRunUrl(text: string): RunRef | null;
/**
 * The run the words name: a run URL, `owner/repository run-id`, or - when
 * `repository` is given, for `--compare` - a bare run id in that repository.
 */
export declare function runRef(words: string[], repository?: string): RunRef;
/** The command line as `{ target, compare, attempt, logs, top, sort, json }`; a UsageError when it does not parse. */
export declare function parseArgs(argv: string[]): Options;
/**
 * Every JSON value in `text`, in order. `gh api --paginate` prints one value
 * per page with nothing between them (`{...}{...}`), which no single
 * `JSON.parse` reads; `--slurp` would wrap them in an array, but only from gh
 * 2.48, and the reader's gh is whatever they installed.
 */
export declare function parseJsonStream(text: string): unknown[];
/** Names made unique in order: the second `build` is `build [2]`, so matrix jobs and repeated steps keep their own rows. */
export declare function uniqueNames(names: string[]): string[];
/**
 * The chain of jobs that decided when the run finished: the job that ended
 * last, then the job that ended last before it started, and so on back. It is
 * read from the timestamps alone; the workflow file and its `needs:` are not.
 */
export declare function criticalPath<J extends Timed>(jobs: J[]): J[];
/**
 * The run as durations: each job's queue time (created to started) and run time
 * (started to completed), each step's time, the wall clock (first job created
 * to last job finished) and the critical path. A job or step still going is
 * measured up to `now`, in milliseconds since the epoch.
 */
export declare function analyse(run: ApiRun & {
    repository: string;
    attempt: number;
}, rawJobs: ApiJob[], now: number): Report;
/**
 * The `trace: <phase> <seconds>s` lines of a job log, each with the time it was
 * written. A log line is an ISO timestamp, a space, then the text; the line is
 * what our scripts print as they close a log group.
 */
export declare function tracePhases(log: string): TracePhase[];
/**
 * Files each phase under the step that was running when its line was written:
 * the last step to start at or before it (the API keeps whole seconds, so a
 * step's start is its second). A phase before every step stays on the job.
 */
export declare function attachPhases<J extends {
    phases: Phase[];
    steps: {
        started: number | null;
        phases: Phase[];
    }[];
}>(job: J, phases: TracePhase[]): J;
/** Every step that started, slowest first, with its job; the first `top` of them. */
export declare function slowestSteps(report: Pick<Report, 'jobs'>, top: number): SlowStep[];
/** A duration for a reader: 0.9s, 42s, 4m 12s, 1h 02m; `-` when there is none. */
export declare function formatDuration(s: number | null): string;
/** A change in duration, signed: +1m 02s, -30s, 0s; `-` when either side is missing. */
export declare function formatChange(s: number | null): string;
/** Rows as aligned text lines, two spaces in, `align` one `l` or `r` per column. */
export declare function table(headers: string[], rows: string[][], align: string): string[];
/** The text report: the run, its jobs, the slowest steps, the critical path and, with `logs`, the phases. */
export declare function renderReport(report: Report, { top, sort, logs }?: {
    top?: number;
    sort?: string;
    logs?: boolean;
}): string[];
/**
 * The two runs side by side: the wall clock, each job's run time by job name
 * and each step's time by job and step name, with the change from `other` to
 * `report`, the largest increase first and the rows one run lacks last.
 */
export declare function compareReports(report: Report, other: Report): ComparisonRow[];
/** The comparison as text, its first `top` rows. */
export declare function renderComparison(rows: ComparisonRow[], report: Report, other: Report, top?: number): string[];
/**
 * The whole tree as one JSON-ready object, for `--json`.
 */
export declare function toJson(report: Report, { top, comparison }?: {
    top?: number;
    comparison?: ComparisonRow[];
}): TraceJson;
export {};
