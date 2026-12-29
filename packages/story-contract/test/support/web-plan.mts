import type { Action, ExecutionPlan } from '../../src/domain/ir.mts';

/** A plan that does the actions given. */
export const planOf = (
  actions: readonly Action[],
  overrides: Partial<ExecutionPlan> = {},
): ExecutionPlan => ({
  storyId: 'send-001',
  area: 'send',
  namespace: null,
  fixture: null,
  scenario: 'Pay',
  slug: 'pay',
  scenarioHash: 'h',
  actions,
  requirements: [],
  ...overrides,
});
