const megabytes = (bytes) => `${(bytes / 1_000_000).toFixed(2)} MB`;
const counts = (summary) => [
    `${summary.stories} stories, ${summary.scenarios} scenarios (${summary.multiScenario} stories with more than one), ${Object.keys(summary.areas).length} areas`,
    `  ${Object.entries(summary.areas)
        .map(([area, count]) => `${area} ${count}`)
        .join(', ')}`,
];
const SHOT_MODES = {
    copy: 'copied in',
    link: 'over the limit, so linked to upstream instead of copied',
};
const shots = (plan) => `shots: ${plan.count} files, ${megabytes(plan.bytes)}, ${SHOT_MODES[plan.mode]} (limit ${megabytes(plan.limitBytes)})`;
const commit = (result) => `${result.source}@${result.sha} (${result.ref})`;
const written = (result, logger) => {
    logger.info(`imported ${commit(result)}: ${counts(result.summary).join('\n')}`);
    logger.info(shots(result.shots));
    logger.info(`${result.diff.changed.length} files written, ${result.diff.removed.length} removed`);
};
const checked = (result, logger) => {
    logger.info(`up to date with ${commit(result)}: ${counts(result.summary).join('\n')}`);
    if (result.newer !== null)
        logger.info(`${result.ref} has moved on to ${result.newer}; run the import to take it`);
};
const DONE = {
    written,
    checked,
};
export const reportImport = (result, logger) => {
    if (result.kind === 'skipped')
        logger.warn(`import skipped: ${result.reason}`);
    else
        DONE[result.kind](result, logger);
};
export const reportVerify = (result, outputDir, logger) => logger.info(`${outputDir} is consistent: ${result.stories} stories, ${result.scenarios} scenarios, ${result.files} files`);
