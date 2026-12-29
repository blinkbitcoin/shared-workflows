import { type CompileOptions } from '../app/compile-flows.mts';
import type { Prepared } from './contract-commands.mts';
import type { Runtime } from './runtime.mts';
/** Compiles the plans to every output the contract has: the flows, and the Jest tests. */
export declare const compileOutputs: (runtime: Runtime, { contract, outcomes, orphans }: Pick<Prepared, 'contract' | 'outcomes' | 'orphans'>, options: Pick<CompileOptions, 'scope' | 'check' | 'strict'>) => Promise<void>;
