import { defaultSelectorStrategy } from '../adapters/default-selector-strategy.mjs';
import { FIXTURES_URL, fixtureClient } from '../adapters/web/fixture-client.mjs';
import { webFlowRunner } from '../adapters/web/web-flow-runner.mjs';
import { webPlanEmitter } from '../adapters/web/web-plan-emitter.mjs';
import { runFlows } from '../app/run-flows.mjs';
import { runRuntime } from '../app/run-runtime.mjs';
import { fail } from '../domain/errors.mjs';
import { flowStem, variantName } from '../domain/flows.mjs';
import { toBytes } from '../domain/text.mjs';
import { reportRun, runJson } from './run-report.mjs';
/*
 * `run --web`: the variants that can run, played in a browser on the app's web build. The
 * plans are the ones the flows are compiled from. A browser is no physical device, so
 * device-only variants are skipped as on an emulator, and what the consumer lists as not
 * drawn by a browser is left out by name. Any red fails the command.
 */
export const WEB_RUN_FILE = 'run-web.json';
export const WEB_ARTIFACTS_DIR = 'run-web-artifacts';
export const WEB_SHOTS_DIR = 'web-shots';
/** Why a browser cannot show the variant: said of the variant itself, or of its story. */
const reasonOf = (web, outcome) => web.notDrawn[variantName(outcome)] ?? web.notDrawn[outcome.storyId];
const empty = async (runtime, directory) => {
    for (const file of await runtime.fs.list(directory))
        await runtime.fs.remove(`${directory}/${file}`);
};
/** Warns of a name that leaves nothing out: a story since renamed, or a typing error. */
const warnOfUnused = (args, runtime, { web, outcomes }) => {
    if (args.area !== null || args.id !== null)
        return;
    const names = new Set(outcomes.flatMap((outcome) => [outcome.storyId, variantName(outcome)]));
    for (const name of Object.keys(web.notDrawn))
        if (!names.has(name))
            runtime.logger.warn(`contract.web.notDrawn names no story: ${name}`);
};
const runnerOf = (runtime, args, { contract, web, refused }) => webFlowRunner({
    fs: runtime.fs,
    selectors: defaultSelectorStrategy(),
    shop: () => runtime.openBrowser(web),
    ask: fixtureClient(runtime.env.STORY_FIXTURES_URL || FIXTURES_URL, runtime.fetch),
    fixtureFlows: contract.fixtureFlows,
    workers: args.workers ?? web.workers,
    exclusive: web.exclusive,
    artifacts: `${contract.reports}/${WEB_ARTIFACTS_DIR}`,
    shots: args.shots ? `${contract.reports}/${WEB_SHOTS_DIR}` : null,
    refused,
});
/** What a browser can show, and what it cannot, each named with its reason. */
const drawable = (runtime, web, outcomes) => {
    const drawn = outcomes.filter((outcome) => reasonOf(web, outcome) === undefined);
    const notDrawn = outcomes
        .filter((outcome) => !drawn.includes(outcome))
        .map((outcome) => ({ id: variantName(outcome), reason: reasonOf(web, outcome) }));
    for (const { id, reason } of notDrawn)
        runtime.logger.warn(`not in a browser: ${id}: ${reason}`);
    return { drawn, notDrawn };
};
export const executeWebRun = async (args, runtime, { contract, outcomes, every, leftOut }) => {
    const web = contract.web ?? fail('config', 'run --web needs a contract.web section');
    const file = `${contract.reports}/${WEB_RUN_FILE}`;
    // A run that does not get to its end leaves no report, rather than the last one's.
    await runtime.fs.remove(file);
    warnOfUnused(args, runtime, { web, outcomes: every });
    const { drawn, notDrawn } = drawable(runtime, web, outcomes);
    const refused = new Set();
    const { directory } = await runRuntime({ fs: runtime.fs, emitter: webPlanEmitter() }, drawn);
    try {
        await empty(runtime, `${contract.reports}/${WEB_ARTIFACTS_DIR}`);
        if (args.shots)
            await empty(runtime, `${contract.reports}/${WEB_SHOTS_DIR}`);
        const result = await runFlows({
            runner: runnerOf(runtime, args, { contract, web, refused }),
            probe: { hasPhysicalDevice: async () => false },
            preparer: { prepare: async () => async () => { } },
            announce: (pick) => runtime.logger.info(`playing ${pick.run.length} flows in a browser`),
        }, drawn, (plan) => `${directory}/${flowStem(plan)}.json`);
        reportRun(result, [], runtime.logger);
        const keptFrom = [...refused].toSorted();
        if (keptFrom.length > 0)
            runtime.logger.info(`the page was kept from: ${keptFrom.join(', ')}`);
        await runtime.fs.write(file, toBytes(runJson(result, [], { notDrawn, refused: keptFrom, leftOut })));
        const red = result.rows.filter((row) => row.status.kind === 'red').length;
        if (red > 0)
            fail('red', `${red} flows red (${file})`);
    }
    finally {
        await runtime.fs.removeTempDir(directory);
    }
};
