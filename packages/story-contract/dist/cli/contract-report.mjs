import { buildReport, COMPILE_STATUSES, } from '../domain/report.mjs';
const counts = ({ counts: of }) => COMPILE_STATUSES.map((status) => `${of[status]} ${status}`).join(', ');
/**
 * One line of counts, the same for every command: the scenarios (each at its worst variant),
 * then the variants (a scenario in one namespace) when some scenario has more than one.
 */
export const summaryLine = ({ total, variants }) => {
    const scenarios = `${total.total} scenarios: ${counts(total)}`;
    return variants.total === total.total
        ? scenarios
        : `${scenarios}; ${variants.total} variants: ${counts(variants)}`;
};
const changes = (diff) => `${diff.changed.length} files written, ${diff.removed.length} removed`;
/** What needs a person's review: never a failure, always said. */
const warnReview = ({ review }, logger) => {
    if (review.stale.length > 0)
        logger.warn(`${review.stale.length} scenarios need review: a reviewed entry for each went stale (see status.md)`);
    for (const orphan of review.orphans)
        logger.warn(orphan);
};
export const reportCompile = (result, directory, logger) => {
    logger.info(summaryLine(result.report));
    warnReview(result.report, logger);
    logger.info(result.kind === 'checked'
        ? `${directory} is up to date`
        : `${directory}: ${changes(result.diff)}`);
};
export const reportStatusFiles = (result, where, logger) => {
    logger.info(summaryLine(result.report));
    warnReview(result.report, logger);
    logger.info(where.check
        ? `${where.directory} is up to date`
        : `${where.directory}: ${changes(result.diff)}`);
};
export const reportRuntime = (result, outcomes, logger) => {
    logger.info(summaryLine(buildReport(outcomes)));
    logger.info(`dry run: ${result.plans.length} plans emitted as ${result.files} files in ${result.directory}; nothing was executed, and the directory is left for inspection`);
};
