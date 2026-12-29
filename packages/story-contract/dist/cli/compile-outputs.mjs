import { compileFlows } from '../app/compile-flows.mjs';
import { outputsOf } from './compose.mjs';
import { reportCompile } from './contract-report.mjs';
/** Compiles the plans to every output the contract has: the flows, and the Jest tests. */
export const compileOutputs = async (runtime, { contract, outcomes, orphans }, options) => {
    for (const { directory, emitter } of outputsOf(contract)) {
        const result = await compileFlows({ fs: runtime.fs, emitter }, outcomes, {
            ...options,
            directory,
            orphans,
        });
        reportCompile(result, directory, runtime.logger);
    }
};
