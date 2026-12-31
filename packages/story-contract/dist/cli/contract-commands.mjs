import path from 'node:path';
import { readStories, selectStories, } from '../app/read-stories.mjs';
import { reportStatus } from '../app/report-status.mjs';
import { resolvePlans } from '../app/resolve-plans.mjs';
import { runRuntime } from '../app/run-runtime.mjs';
import { fail } from '../domain/errors.mjs';
import { checkSmoke, checkWithout, selectRun } from '../domain/run-selection.mjs';
import { pickedBy } from './affected-stories.mjs';
import { compileOutputs } from './compile-outputs.mjs';
import { flowEmitter, reporters, resolveDeps, verifyDeps } from './compose.mjs';
import { configOf } from './config.mjs';
import { reportRuntime, reportStatusFiles } from './contract-report.mjs';
import { executeRun } from './run-flows.mjs';
import { executeJestRun } from './run-jest.mjs';
import { assertRunOptions } from './run-options.mjs';
import { executeWebRun } from './run-web.mjs';
const EVERY_STORY = { area: null, id: null };
/** Config, stories, resolver chain, then every selected scenario resolved: what all share. */
export const prepare = async (args, runtime, options) => {
    const loaded = await configOf(args, runtime);
    const contract = loaded.contract ??
        fail('config', `${args.config} has no contract section, which ${args.command} needs`);
    const stories = await readStories(verifyDeps(runtime), loaded.outputDir);
    const llm = options.llm === undefined ? undefined : await options.llm(contract);
    const { deps, orphans } = await resolveDeps(runtime, contract, {
        stories,
        ...(llm === undefined ? {} : { llm }),
    });
    const { stories: selected, scope } = selectStories(stories, options.filter);
    const outcomes = await resolvePlans(deps, selected);
    return {
        contract,
        outputDir: loaded.outputDir,
        stories: selected,
        outcomes,
        scope,
        deps,
        orphans,
    };
};
export const compileCommand = async (args, runtime) => {
    if (args.llm)
        fail('usage', 'compile never asks the LLM: drop --llm (run --runtime takes it)');
    const prepared = await prepare(args, runtime, { filter: args });
    await compileOutputs(runtime, prepared, {
        scope: prepared.scope,
        check: args.check,
        strict: args.strict,
    });
};
const reportCommand = async (args, runtime) => {
    if (args.area !== null || args.id !== null)
        fail('usage', 'report covers every story; --area and --id are for compile and run');
    const { contract, outcomes, orphans } = await prepare(args, runtime, { filter: EVERY_STORY });
    const result = await reportStatus({ fs: runtime.fs, reporters: reporters() }, outcomes, {
        directory: contract.reports,
        check: args.check,
        orphans,
    });
    reportStatusFiles(result, { directory: contract.reports, check: args.check }, runtime.logger);
};
/** The smoke set, with `--smoke`; and that what the run is told to take or leave out is there. */
const checkedSmoke = (args, { contract, outcomes }) => {
    const smoke = args.smoke
        ? (contract.smoke ?? fail('config', 'run --smoke needs contract.smoke, the stories it takes'))
        : null;
    if (args.area !== null || args.id !== null)
        return smoke;
    // Beside the affected stories the smoke set always runs, so it is held to the same.
    const always = args.affected === null ? smoke : contract.smoke;
    if (always !== null)
        checkSmoke(outcomes, always);
    checkWithout(outcomes, args.without);
    return smoke;
};
/** The part of the prepared variants this run takes, and in words what it leaves out. */
const selected = async (args, runtime, prepared) => {
    const { contract, outcomes: every } = prepared;
    const smoke = checkedSmoke(args, prepared);
    const { affected, picked } = await pickedBy(args, runtime, prepared);
    const { outcomes, leftOut } = selectRun(every, {
        smoke,
        without: args.without,
        shard: args.shard,
        affected,
    });
    for (const [kind, count] of Object.entries(leftOut))
        runtime.logger.info(`left out: ${count} that need ${kind}`);
    const reports = args.reports === null ? contract.reports : path.resolve(runtime.cwd, args.reports);
    return { ...prepared, contract: { ...contract, reports }, outcomes, leftOut, every, picked };
};
/** What plays the stories: the app's Jest, a browser, or a device. */
const played = ({ jest, web }) => {
    if (jest)
        return executeJestRun;
    return web ? executeWebRun : executeRun;
};
/**
 * `run`: the committed flows on a device, or with --runtime, the plans emitted afresh into a
 * scratch directory; `--runtime --dry-run` stops before the device. With --llm (runtime
 * mode only), the chain's LLM slot plans what the library leaves pending; its plans are used
 * for this run alone, never written.
 */
export const runCommand = (llmSlot) => async (args, runtime) => {
    assertRunOptions(args);
    const llm = args.runtime ? llmSlot(args, runtime) : undefined;
    const prepared = await selected(args, runtime, await prepare(args, runtime, { filter: args, ...(llm === undefined ? {} : { llm }) }));
    if (!args.dryRun)
        return played(args)(args, runtime, prepared);
    const result = await runRuntime({ fs: runtime.fs, emitter: flowEmitter(prepared.contract) }, prepared.outcomes);
    reportRuntime(result, prepared.outcomes, runtime.logger);
};
export const CONTRACT_COMMANDS = {
    compile: compileCommand,
    report: reportCommand,
};
