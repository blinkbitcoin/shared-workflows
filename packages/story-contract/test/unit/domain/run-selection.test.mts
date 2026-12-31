import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { ExecutionPlan } from '../../../src/domain/ir.mts';
import type { ScenarioOutcome } from '../../../src/domain/outcome.mts';
import {
  checkSmoke,
  checkWithout,
  type RunSelection,
  selectRun,
} from '../../../src/domain/run-selection.mts';
import { outcome } from '../../support/builders.mts';

const story = (storyId: string, needs: readonly string[] = [], planned = true): ScenarioOutcome =>
  outcome({
    storyId,
    slug: 'pay',
    namespace: 'custodial',
    status: { kind: planned ? 'ready' : 'pending', reason: '' },
    plan: planned
      ? ({
          storyId,
          requirements: needs.map((kind) => ({ kind, reason: 'why' })),
        } as unknown as ExecutionPlan)
      : null,
  });

const EVERY = [
  story('send-003'),
  story('send-001', ['credentials:payments']),
  story('send-002'),
  story('send-004', [], false),
  story('send-005', ['backend:card', 'credentials:payments']),
];
const ALL: RunSelection = { smoke: null, without: [], shard: null, affected: null };

const taken = (selection: Partial<RunSelection>) =>
  selectRun(EVERY, { ...ALL, ...selection }).outcomes.map(({ storyId }) => storyId);

describe('selectRun', () => {
  it('takes every story when nothing is asked', () => {
    assert.deepEqual(selectRun(EVERY, ALL), { outcomes: EVERY, leftOut: {} });
  });

  it('takes the smoke set alone, by story or by variant', () => {
    assert.deepEqual(taken({ smoke: ['send-002', 'custodial/send-003--pay'] }), [
      'send-003',
      'send-002',
    ]);
  });

  it('leaves out what needs a requirement, each counted once', () => {
    const result = selectRun(EVERY, { ...ALL, without: ['credentials:payments', 'backend:card'] });
    assert.deepEqual(
      result.outcomes.map(({ storyId }) => storyId),
      ['send-003', 'send-002', 'send-004'],
    );
    assert.deepEqual(result.leftOut, { 'credentials:payments': 2 });
  });

  it('takes the variants a change can affect, and keeps count of what no run plays', () => {
    const affected = new Set(['custodial/send-002--pay', 'custodial/send-005--pay']);
    assert.deepEqual(taken({ affected }), ['send-002', 'send-004', 'send-005']);
    assert.deepEqual(taken({ affected: new Set() }), ['send-004']);
  });

  it('splits the stories into parts that hold each one once', () => {
    const parts = [1, 2, 3].map((index) => taken({ shard: { index, total: 3 } }));
    // By name, in turn; the one no run plays is counted by the first part alone.
    assert.deepEqual(
      parts,
      [['send-001', 'send-004', 'send-005'], ['send-002'], ['send-003']].map((part) =>
        EVERY.map(({ storyId }) => storyId).filter((id) => part.includes(id)),
      ),
    );
    assert.deepEqual(parts.flat().toSorted(), EVERY.map(({ storyId }) => storyId).toSorted());
  });

  it('deals the stories out whatever a change can affect, so machines that differ lose none', () => {
    const affected = new Set(['custodial/send-001--pay', 'custodial/send-002--pay']);
    const second = { shard: { index: 2, total: 3 } };
    assert.deepEqual(taken(second), ['send-002']);
    assert.deepEqual(taken({ ...second, affected }), ['send-002']);
    assert.deepEqual(taken({ shard: { index: 3, total: 3 }, affected }), []);
  });

  it('counts as left out only what the change can affect', () => {
    const affected = new Set(['custodial/send-001--pay']);
    const { leftOut } = selectRun(EVERY, { ...ALL, affected, without: ['credentials:payments'] });
    assert.deepEqual(leftOut, { 'credentials:payments': 1 });
  });

  it('makes the parts of what is left', () => {
    assert.deepEqual(taken({ without: ['credentials:payments'], shard: { index: 2, total: 2 } }), [
      'send-003',
    ]);
  });
});

describe('checkSmoke', () => {
  it('takes names of stories and of variants', () => {
    checkSmoke(EVERY, ['send-001', 'custodial/send-002--pay']);
  });

  it('fails on a name no story has', () => {
    assert.throws(() => checkSmoke(EVERY, ['send-001', 'send-900']), {
      code: 'config',
      message: 'contract.smoke names no story: send-900',
    });
  });

  it('fails on a name whose story cannot run', () => {
    assert.throws(() => checkSmoke(EVERY, ['send-001', 'send-004']), {
      code: 'config',
      message: 'contract.smoke names a story that cannot run: send-004',
    });
  });
});

describe('checkWithout', () => {
  it('takes what a story needs, and fails on what none does', () => {
    checkWithout(EVERY, ['credentials:payments', 'backend:card']);
    assert.throws(() => checkWithout(EVERY, ['credentials:payments', 'credentials:payment']), {
      code: 'config',
      message: '--without: no story needs credentials:payment',
    });
  });
});
