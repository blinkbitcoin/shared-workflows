import assert from 'node:assert/strict';
import { jestStoryEmitter } from '../../src/adapters/jest-story-emitter.mts';
import type { Action, ExecutionPlan, Selector } from '../../src/domain/ir.mts';
import type { JestLists } from '../../src/domain/jest-config.mts';
import type { RequirementKind } from '../../src/domain/requirements.mts';
import { toText } from '../../src/domain/text.mts';

export const NO_LISTS: JestLists = {
  exclusive: [],
  releaseBuild: [],
  hardware: {},
  iphone: { words: [], labels: {}, swipesBack: {}, tapsBack: {}, androidOnly: {} },
};

export type Overrides = Partial<Omit<ExecutionPlan, 'requirements'>> & {
  readonly requirements?: readonly { readonly kind: string; readonly reason: string }[];
};

export const plan = (overrides: Overrides): ExecutionPlan => ({
  storyId: 'send-001',
  area: 'send',
  namespace: 'custodial',
  fixture: null,
  scenario: 'Pay an "invoice"',
  slug: 'pay-an-invoice',
  scenarioHash: 'sha256:x',
  actions: [{ kind: 'back' }],
  ...overrides,
  requirements: (overrides.requirements ?? []).map(({ kind, reason }) => ({
    kind: kind as RequirementKind,
    reason,
  })),
});

export const emitterOf = (lists: Partial<JestLists> = {}) =>
  jestStoryEmitter({
    story: '../app/story',
    fixtureFlows: { account: '../fixtures/account.yaml' },
    platform: 'android',
    available: new Set(['backend:card']),
    lists: { ...NO_LISTS, ...lists },
  });

export const text = (value: string): Selector => ({ kind: 'text', value });
/** The one test written for a plan. */
export const emit = (overrides: Overrides, lists: Partial<JestLists> = {}) => {
  const [, file] = emitterOf(lists).emit([plan(overrides)]);
  assert.ok(file);
  return { path: file.path, text: toText(file.bytes) };
};
/** The tests written for the plans of one story. */
export const emitAll = (plans: readonly Overrides[], lists: Partial<JestLists> = {}): string[] =>
  emitterOf(lists)
    .emit(plans.map(plan))
    .slice(1)
    .map(({ bytes }) => toText(bytes));
/** What the test does: the lines inside its function. */
export const body = (...actions: Action[]): string =>
  /async \(app\) => \{\n(.*)\n\}\);\n$/s.exec(emit({ actions }).text)?.[1] ?? '';
