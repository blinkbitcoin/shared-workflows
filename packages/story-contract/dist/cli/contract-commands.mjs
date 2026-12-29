import { compileFlows } from '../app/compile-flows.mjs';
import { readStories, selectStories, } from '../app/read-stories.mjs';
import { reportStatus } from '../app/report-status.mjs';
import { resolvePlans } from '../app/resolve-plans.mjs';
import { runRuntime } from '../app/run-runtime.mjs';
import { fail } from '../domain/errors.mjs';
import { flowEmitter, reporters, resolveDeps, verifyDeps } from './compose.mjs';
import { configOf } from './config.mjs';
import { reportCompile, reportRuntime, reportStatusFiles } from './contract-report.mjs';
import { executeRun } from './run-flows.mjs';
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
    const { contract, outcomes, scope, orphans } = await prepare(args, runtime, { filter: args });
    const result = await compileFlows({ fs: runtime.fs, emitter: flowEmitter(contract) }, outcomes, {
        directory: contract.flows,
        scope,
        check: args.check,
        strict: args.strict,
        orphans,
    });
    reportCompile(result, contract.flows, runtime.logger);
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
/** Some options are for a run in a browser alone, and some for one on a device. */
const assertWebOptions = (args) => {
    if (!args.web && (args.shots || args.workers !== null))
        fail('usage', '--shots and --workers are for run --web');
    if (args.web && (args.dryRun || args.device !== null || args.coverage))
        fail('usage', '--dry-run, --device and --coverage are not for run --web');
};
/** --dry-run and --llm belong to runtime mode alone. */
const assertRunOptions = (args) => {
    if (args.dryRun && !args.runtime)
        fail('usage', '--dry-run is for run --runtime');
    if (args.llm && !args.runtime)
        fail('usage', 'the committed flows never ask the LLM: --llm needs --runtime');
};
/**
 * `run`: the committed flows on a device, or with --runtime, the plans emitted afresh into a
 * scratch directory; `--runtime --dry-run` stops before the device. With --llm (runtime
 * mode only), the chain's LLM slot plans what the library leaves pending; its plans are used
 * for this run alone, never written.
 */
export const runCommand = (llmSlot) => async (args, runtime) => {
    assertRunOptions(args);
    assertWebOptions(args);
    const llm = args.runtime ? llmSlot(args, runtime) : undefined;
    const prepared = await prepare(args, runtime, {
        filter: args,
        ...(llm === undefined ? {} : { llm }),
    });
    if (args.web)
        return executeWebRun(args, runtime, prepared);
    if (!args.dryRun)
        return executeRun(args, runtime, prepared);
    const result = await runRuntime({ fs: runtime.fs, emitter: flowEmitter(prepared.contract) }, prepared.outcomes);
    reportRuntime(result, prepared.outcomes, runtime.logger);
};
export const CONTRACT_COMMANDS = {
    compile: compileCommand,
    report: reportCommand,
};
