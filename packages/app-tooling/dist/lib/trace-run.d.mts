/** An argument the program cannot use: it prints the usage and exits 2. */
export declare class UsageError extends Error {
}
/** A fetch that failed or answered something unreadable: the program exits 1. */
export declare class TraceError extends Error {
}
export declare const USAGE: string;
/** How many steps the slowest-steps table, and rows the comparison, show unless `--top` says. */
export declare const TOP_DEFAULT = 15;
/** The orders the jobs table takes: when each job finished, or its run time, longest first. */
export declare const SORTS: string[];
/** A run's URL as `{ repository, runId, attempt }`, the attempt only when the URL names one; null otherwise. */
export declare function parseRunUrl(text: any): {
    repository: string;
    runId: string | undefined;
} | null;
/**
 * The run the words name: a run URL, `owner/repository run-id`, or - when
 * `repository` is given, for `--compare` - a bare run id in that repository.
 */
export declare function runRef(words: any, repository: any): {
    repository: any;
    runId: any;
};
/** The command line as `{ target, compare, attempt, logs, top, sort, json }`; a UsageError when it does not parse. */
export declare function parseArgs(argv: any): {
    logs: boolean;
    top: number;
    sort: string;
    target: {
        repository: any;
        runId: any;
    };
    compare: {
        repository: any;
        runId: any;
    } | undefined;
};
/**
 * Every JSON value in `text`, in order. `gh api --paginate` prints one value
 * per page with nothing between them (`{...}{...}`), which no single
 * `JSON.parse` reads; `--slurp` would wrap them in an array, but only from gh
 * 2.48, and the reader's gh is whatever they installed.
 */
export declare function parseJsonStream(text: any): any[];
/** Names made unique in order: the second `build` is `build [2]`, so matrix jobs and repeated steps keep their own rows. */
export declare function uniqueNames(names: any): any;
/**
 * The chain of jobs that decided when the run finished: the job that ended
 * last, then the job that ended last before it started, and so on back. It is
 * read from the timestamps alone; the workflow file and its `needs:` are not.
 */
export declare function criticalPath(jobs: any): any[];
/**
 * The run as durations: each job's queue time (created to started) and run time
 * (started to completed), each step's time, the wall clock (first job created
 * to last job finished) and the critical path. A job or step still going is
 * measured up to `now`, in milliseconds since the epoch.
 */
export declare function analyse(run: any, rawJobs: any, now: any): {
    run: {
        id: any;
        name: any;
        repository: any;
        attempt: any;
        url: any;
        sha: any;
        workflow: any;
    };
    start: number | null;
    running: any;
    wall_s: number | null;
    jobs: any;
    critical_path: any[];
};
/**
 * The `trace: <phase> <seconds>s` lines of a job log, each with the time it was
 * written. A log line is an ISO timestamp, a space, then the text; the line is
 * what our scripts print as they close a log group.
 */
export declare function tracePhases(log: any): {
    at: number;
    name: string | undefined;
    s: number;
}[];
/**
 * Files each phase under the step that was running when its line was written:
 * the last step to start at or before it (the API keeps whole seconds, so a
 * step's start is its second). A phase before every step stays on the job.
 */
export declare function attachPhases(job: any, phases: any): any;
/** Every step that started, slowest first, with its job; the first `top` of them. */
export declare function slowestSteps(report: any, top: any): any;
/** A duration for a reader: 0.9s, 42s, 4m 12s, 1h 02m; `-` when there is none. */
export declare function formatDuration(s: any): string;
/** A change in duration, signed: +1m 02s, -30s, 0s; `-` when either side is missing. */
export declare function formatChange(s: any): string;
/** Rows as aligned text lines, two spaces in, `align` one `l` or `r` per column. */
export declare function table(headers: any, rows: any, align: any): any[];
/** The text report: the run, its jobs, the slowest steps, the critical path and, with `logs`, the phases. */
export declare function renderReport(report: any, { top, sort, logs }?: {
    logs?: boolean | undefined;
    sort?: string | undefined;
    top?: number | undefined;
}): any[];
/**
 * The two runs side by side: the wall clock, each job's run time by job name
 * and each step's time by job and step name, with the change from `other` to
 * `report`, the largest increase first and the rows one run lacks last.
 */
export declare function compareReports(report: any, other: any): {
    name: string;
    this_s: any;
    other_s: any;
    change_s: number | null;
}[];
/** The comparison as text, its first `top` rows. */
export declare function renderComparison(rows: any, report: any, other: any, top?: number): any[];
/**
 * The whole tree as one JSON-ready object, for `--json`.
 * The options are typed here because TypeScript 7.1 leaves an option without a
 * default out of the declaration it writes for a JavaScript function.
 *
 * @param {any} report
 * @param {{ top?: number, comparison?: any }} [options]
 */
export declare function toJson(report: any, { top, comparison }?: {
    top?: number | undefined;
}): {
    run: any;
    jobs: any;
    critical_path: any;
    slowest: any;
};
