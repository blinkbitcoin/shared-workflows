import path from 'node:path';
import {
  readStories,
  type StoryFilter,
  type StoryScenarios,
  selectStories,
} from '../app/read-stories.mts';
import { reportStatus } from '../app/report-status.mts';
import { type ResolveDeps, resolvePlans } from '../app/resolve-plans.mts';
import { runRuntime } from '../app/run-runtime.mts';
import type { ContractConfig } from '../domain/contract-config.mts';
import { fail } from '../domain/errors.mts';
import type { FlowScope } from '../domain/flows.mts';
import type { ScenarioOutcome } from '../domain/report.mts';
import type { Orphan } from '../domain/review.mts';
import { checkSmoke, checkWithout, type Selected, selectRun } from '../domain/run-selection.mts';
import type { StepResolver } from '../ports/step-resolver.mts';
import { type Picked, pickedBy } from './affected-stories.mts';
import type { CliArgs } from './args.mts';
import { compileOutputs } from './compile-outputs.mts';
import { flowEmitter, reporters, resolveDeps, verifyDeps } from './compose.mts';
import { configOf } from './config.mts';
import { reportRuntime, reportStatusFiles } from './contract-report.mts';
import { executeRun } from './run-flows.mts';
import { executeJestRun } from './run-jest.mts';
import { assertRunOptions } from './run-options.mts';
import { executeWebRun } from './run-web.mts';
import type { Runtime } from './runtime.mts';

export type Prepared = {
  readonly contract: ContractConfig;
  readonly outputDir: string;
  readonly stories: readonly StoryScenarios[];
  /** One per variant: a scenario in one of its namespaces. */
  readonly outcomes: readonly ScenarioOutcome[];
  readonly scope: FlowScope;
  /** The resolve deps the outcomes came from, the classifier among them. */
  readonly deps: ResolveDeps;
  /** Reviewed entries for no scenario: listed in the reports, never fatal. */
  readonly orphans: readonly Orphan[];
};

/** What one run takes: `outcomes` are its own, `every` all the filter gave. */
export type Running = Prepared &
  Pick<Selected, 'leftOut'> & {
    readonly every: Prepared['outcomes'];
    readonly picked: Picked;
  };

/** Builds the LLM slot's resolver once the contract is known; compile never passes one. */
export type LlmSlot = (contract: ContractConfig) => Promise<StepResolver>;

const EVERY_STORY: StoryFilter = { area: null, id: null };

/** Config, stories, resolver chain, then every selected scenario resolved: what all share. */
export const prepare = async (
  args: CliArgs,
  runtime: Runtime,
  options: { readonly filter: StoryFilter; readonly llm?: LlmSlot },
): Promise<Prepared> => {
  const loaded = await configOf(args, runtime);
  const contract =
    loaded.contract ??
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

export const compileCommand = async (args: CliArgs, runtime: Runtime): Promise<void> => {
  if (args.llm) fail('usage', 'compile never asks the LLM: drop --llm (run --runtime takes it)');
  const prepared = await prepare(args, runtime, { filter: args });
  await compileOutputs(runtime, prepared, {
    scope: prepared.scope,
    check: args.check,
    strict: args.strict,
  });
};

const reportCommand = async (args: CliArgs, runtime: Runtime): Promise<void> => {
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
const checkedSmoke = (args: CliArgs, { contract, outcomes }: Prepared): ContractConfig['smoke'] => {
  const smoke = args.smoke
    ? (contract.smoke ?? fail('config', 'run --smoke needs contract.smoke, the stories it takes'))
    : null;
  if (args.area !== null || args.id !== null) return smoke;
  // Beside the affected stories the smoke set always runs, so it is held to the same.
  const always = args.affected === null ? smoke : contract.smoke;
  if (always !== null) checkSmoke(outcomes, always);
  checkWithout(outcomes, args.without);
  return smoke;
};

/** The part of the prepared variants this run takes, and in words what it leaves out. */
const selected = async (args: CliArgs, runtime: Runtime, prepared: Prepared): Promise<Running> => {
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
  const reports =
    args.reports === null ? contract.reports : path.resolve(runtime.cwd, args.reports);
  return { ...prepared, contract: { ...contract, reports }, outcomes, leftOut, every, picked };
};

/** What plays the stories: the app's Jest, a browser, or a device. */
const played = ({ jest, web }: CliArgs) => {
  if (jest) return executeJestRun;
  return web ? executeWebRun : executeRun;
};

/**
 * `run`: the committed flows on a device, or with --runtime, the plans emitted afresh into a
 * scratch directory; `--runtime --dry-run` stops before the device. With --llm (runtime
 * mode only), the chain's LLM slot plans what the library leaves pending; its plans are used
 * for this run alone, never written.
 */
export const runCommand =
  (llmSlot: (args: CliArgs, runtime: Runtime) => LlmSlot | undefined) =>
  async (args: CliArgs, runtime: Runtime): Promise<void> => {
    assertRunOptions(args);
    const llm = args.runtime ? llmSlot(args, runtime) : undefined;
    const prepared = await selected(
      args,
      runtime,
      await prepare(args, runtime, { filter: args, ...(llm === undefined ? {} : { llm }) }),
    );
    if (!args.dryRun) return played(args)(args, runtime, prepared);
    const result = await runRuntime(
      { fs: runtime.fs, emitter: flowEmitter(prepared.contract) },
      prepared.outcomes,
    );
    reportRuntime(result, prepared.outcomes, runtime.logger);
  };

export const CONTRACT_COMMANDS = {
  compile: compileCommand,
  report: reportCommand,
} as const;
