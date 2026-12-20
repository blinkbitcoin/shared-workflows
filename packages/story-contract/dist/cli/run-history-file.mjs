import { contentHash } from '../domain/hash.mjs';
import { flakyVariants, parseRunHistory, recordRun } from '../domain/run-history.mjs';
import { toBytes, toText } from '../domain/text.mjs';
/*
 * <reports>/run-history.json: the last runs of each variant on this machine, which tell a
 * flaky flow from a failing one (domain/run-history.mts).
 */
export const HISTORY_FILE = 'run-history.json';
/** The commit the run is at, or null when git cannot say or the working tree has changes. */
const commitOf = async (runtime) => {
    const head = await runtime.runner.run('git', ['rev-parse', 'HEAD'], { cwd: runtime.cwd });
    const changes = await runtime.runner.run('git', ['status', '--porcelain'], { cwd: runtime.cwd });
    const clean = changes.code === 0 && changes.stdout.trim() === '';
    return head.code === 0 && clean ? head.stdout.trim() : null;
};
/** The history file's content; a missing file is no history. */
export const readHistory = async (runtime, file) => {
    const bytes = await runtime.fs.read(file);
    return parseRunHistory(bytes === null ? null : JSON.parse(toText(bytes)), file);
};
/** Adds the run's rows to the history file and answers the variants it shows to be flaky. */
export const recordHistory = async (runtime, { reports, rows, fileOf, }) => {
    const file = `${reports}/${HISTORY_FILE}`;
    const records = await Promise.all(rows.map(async (row) => ({
        id: row.variant.name,
        flow: contentHash((await runtime.fs.read(fileOf(row))) ?? new Uint8Array()),
        status: row.status.kind === 'green' ? 'green' : 'red',
        reason: row.status.reason,
    })));
    const run = { at: runtime.now(), commit: await commitOf(runtime) };
    const history = recordRun(await readHistory(runtime, file), records, run);
    await runtime.fs.write(file, toBytes(`${JSON.stringify(history, null, 2)}\n`));
    const ran = new Set(records.map((record) => record.id));
    return flakyVariants(history).filter((flaky) => ran.has(flaky.id));
};
