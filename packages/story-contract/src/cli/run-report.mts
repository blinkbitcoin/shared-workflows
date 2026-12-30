import type { RunResult } from '../app/run-flows.mts';
import { deviceWarning } from '../domain/run.mts';
import type { Flaky } from '../domain/run-history.mts';
import type { Logger } from '../ports/logger.mts';

/* What a run came to, on a device or in a browser: in words, and as the reports' JSON. */

/** Each red flow, with where its screenshots and log were kept; each flow's warnings. */
const reportRows = (rows: RunResult['rows'], logger: Logger): void => {
  for (const row of rows.filter((item) => item.status.kind === 'red'))
    logger.error(
      `red: ${row.variant.name}: ${row.status.reason}` +
        (row.artifacts === null ? '' : ` (screenshots and log: ${row.artifacts})`),
    );
  for (const row of rows)
    for (const warning of row.warnings) logger.warn(`${row.variant.name}: ${warning}`);
};

/** What came of the run, for a person: each red, each warning, then the totals. */
export const reportRun = (result: RunResult, flaky: readonly Flaky[], logger: Logger): void => {
  const red = result.rows.filter((row) => row.status.kind === 'red');
  reportRows(result.rows, logger);
  const retried = result.rows.filter((row) => row.retried).map((row) => row.variant.name);
  if (retried.length > 0)
    logger.warn(`ran again after the device or runner failed: ${retried.join(', ')}`);
  for (const item of flaky)
    logger.warn(
      `flaky: ${item.id} passed ${item.green} and failed ${item.red} times at ${item.commit.slice(0, 9)}; last: ${item.lastReason}`,
    );
  const held = Object.entries(result.pick.held).map(([status, total]) => `${total} ${status}`);
  logger.info(
    `${result.rows.length - red.length} green, ${red.length} red` +
      (held.length === 0 ? '' : `; not run: ${held.join(', ')}`),
  );
  const warning = deviceWarning(result.pick.deviceSkipped);
  if (warning !== null) logger.warn(warning);
};

/** What came of the run, for a program, with what only that kind of run has to say. */
export const runJson = (
  result: RunResult,
  flaky: readonly Flaky[],
  more: Readonly<Record<string, unknown>> = {},
): string =>
  `${JSON.stringify(
    {
      formatVersion: 1,
      variants: result.rows.map(
        ({ variant, status, retried, infrastructure, artifacts, warnings }) => ({
          id: variant.name,
          storyId: variant.outcome.storyId,
          scenario: variant.outcome.scenario,
          status: status.kind,
          reason: status.reason,
          retried,
          infrastructure,
          artifacts,
          warnings,
        }),
      ),
      flaky,
      deviceSkipped: result.pick.deviceSkipped.map((outcome) => outcome.storyId),
      held: result.pick.held,
      ...more,
    },
    null,
    2,
  )}\n`;
