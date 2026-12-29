import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { networkFaults, proxyNetwork } from '../../../src/domain/network-faults.mts';
import type { Rule } from '../../../src/domain/network-rules.mts';

const DOWN: Rule = { effect: 'refuse' };
const PRICES: Rule = { operations: ['prices'], effect: 'refuse' };
const ORDER: Rule = { operations: ['order'], effect: 'hold' };
const faults = networkFaults({ 'backend-down': DOWN, prices: PRICES, order: ORDER });

const recorded = () => {
  const calls: (readonly Rule[] | 'quiet')[] = [];
  const proxy = {
    rules: (next: readonly Rule[]) => void calls.push(next),
    quiet: async () => void calls.push('quiet'),
  };
  return { calls, network: proxyNetwork(proxy) };
};

describe('the network-fault fixture', () => {
  it('turns a fault on, a second beside it, and one off again', async () => {
    const { calls, network } = recorded();
    const fixture = faults.fixture(network);
    assert.deepEqual(await fixture({ name: 'backend-down', on: 'true' }), { on: 'backend-down' });
    assert.deepEqual(await fixture({ name: 'prices', on: 'true' }), {
      on: 'backend-down,prices',
    });
    assert.deepEqual(await fixture({ name: 'backend-down', on: 'false' }), { on: 'prices' });
    // A fault comes on once the app's requests are at rest; one going off waits for nothing.
    assert.deepEqual(calls, ['quiet', [DOWN], 'quiet', [DOWN, PRICES], [PRICES]]);
    assert.deepEqual(network.on(), ['prices']);
  });

  it('keeps a fault that is already on as one', async () => {
    const { calls, network } = recorded();
    const fixture = faults.fixture(network);
    await fixture({ name: 'backend-down', on: 'true' });
    assert.deepEqual(await fixture({ name: 'backend-down', on: 'true' }), { on: 'backend-down' });
    assert.deepEqual(calls.at(-1), [DOWN]);
  });

  it('fails on a fault it does not know, and on anything but true or false', async () => {
    const fixture = faults.fixture(recorded().network);
    await assert.rejects(
      fixture({ name: 'solar-flare', on: 'true' }),
      /network-fault: no fault "solar-flare" \(backend-down, prices, order\)/,
    );
    await assert.rejects(fixture({ on: 'true' }), /network-fault: no fault "undefined"/);
    await assert.rejects(
      fixture({ name: 'backend-down', on: 'maybe' }),
      /network-fault: on must be true or false, not "maybe"/,
    );
  });

  it('fails with what to start when nothing stands between the app and the backend', async () => {
    await assert.rejects(
      faults.fixture(null)({ name: 'backend-down', on: 'true' }),
      /network-fault: no story proxy is running between the app and the backend/,
    );
  });
});

describe('the faults a flow starts with', () => {
  it('makes the network whole when a flow asks for none, and is nothing without a proxy', async () => {
    const { calls, network } = recorded();
    await faults.fixture(network)({ name: 'backend-down', on: 'true' });
    faults.fromStart(network, undefined);
    assert.deepEqual(calls.at(-1), []);
    assert.deepEqual(network.on(), []);
    faults.fromStart(null, undefined);
  });

  it('turns on the faults a flow starts with, and no other', async () => {
    const { calls, network } = recorded();
    await faults.fixture(network)({ name: 'backend-down', on: 'true' });
    faults.fromStart(network, 'prices,order');
    assert.deepEqual(calls.at(-1), [PRICES, ORDER]);
    assert.deepEqual(network.on(), ['prices', 'order']);
  });

  it('fails on a fault it does not know, and on any fault without a proxy', () => {
    assert.throws(
      () => faults.fromStart(recorded().network, 'solar-flare'),
      /network-fault: no fault "solar-flare"/,
    );
    assert.throws(
      () => faults.fromStart(null, 'prices'),
      /network-fault: no story proxy is running/,
    );
  });
});
