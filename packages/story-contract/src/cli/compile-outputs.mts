import { type CompileOptions, compileFlows } from '../app/compile-flows.mts';
import { outputsOf } from './compose.mts';
import type { Prepared } from './contract-commands.mts';
import { reportCompile } from './contract-report.mts';
import type { Runtime } from './runtime.mts';

/** Compiles the plans to every output the contract has: the flows, and the Jest tests. */
export const compileOutputs = async (
  runtime: Runtime,
  { contract, outcomes, orphans }: Pick<Prepared, 'contract' | 'outcomes' | 'orphans'>,
  options: Pick<CompileOptions, 'scope' | 'check' | 'strict'>,
): Promise<void> => {
  for (const { directory, emitter } of outputsOf(contract)) {
    const result = await compileFlows({ fs: runtime.fs, emitter }, outcomes, {
      ...options,
      directory,
      orphans,
    });
    reportCompile(result, directory, runtime.logger);
  }
};
