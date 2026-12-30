import type { ContractConfig } from '../domain/contract-config.mts';
import { flowStem } from '../domain/flows.mts';
import type { ExecutionPlan } from '../domain/ir.mts';
import type { JestConfig } from '../domain/jest-config.mts';
import type { ScenarioOutcome } from '../domain/outcome.mts';
import { toText } from '../domain/text.mts';
import { jestEmitter } from './compose.mts';

/* The generated story tests (contract.jest) as compile writes them, by story. */

export type EmittedTest = { readonly file: string; readonly text: string };

const SERIAL = '.serial.story.spec.tsx';

export const isSerialTest = (file: string): boolean => file.endsWith(SERIAL);

/**
 * The test of each plan. Every scenario of a story is emitted, also when another machine runs
 * it: what the contract's lists say is of the story, and is checked against all of it.
 */
export const emittedTests = (
  contract: ContractConfig,
  jest: JestConfig,
  outcomes: readonly ScenarioOutcome[],
): ((plan: ExecutionPlan) => EmittedTest) => {
  const texts = new Map(
    jestEmitter(contract, jest)
      .emit(outcomes.flatMap(({ plan }) => (plan === null ? [] : [plan])))
      .map(({ path, bytes }) => [path, toText(bytes)]),
  );
  return (plan) => {
    const serial = `${flowStem(plan)}${SERIAL}`;
    const name = texts.has(serial) ? serial : `${flowStem(plan)}.story.spec.tsx`;
    return { file: `${jest.stories}/${name}`, text: texts.get(name) as string };
  };
};
