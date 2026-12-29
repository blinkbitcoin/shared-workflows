import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ANSWER_MS, within } from '../../../../src/adapters/web/limit.mts';

const never = () => new Promise(() => {});

describe('within', () => {
  it('answers what the call answers, or fails as it does', async () => {
    assert.equal(await within(ANSWER_MS, async () => 'here'), 'here');
    await assert.rejects(
      within(ANSWER_MS, () => Promise.reject(new Error('crashed'))),
      /crashed/,
    );
  });

  it('gives up on a call that takes too long, and says so once', async () => {
    let late = 0;
    const count = () => {
      late += 1;
    };
    await assert.rejects(within(20, never, count), {
      code: 'runner',
      message: 'the page has not answered for 0.02 seconds',
    });
    assert.equal(late, 1);
    await assert.rejects(within(1, never), { code: 'runner' });
  });
});
