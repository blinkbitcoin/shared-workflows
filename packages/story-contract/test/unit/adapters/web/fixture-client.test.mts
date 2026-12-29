import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { fixtureClient } from '../../../../src/adapters/web/fixture-client.mts';

describe('fixtureClient', () => {
  it('asks the service and answers what it answered', async () => {
    const asked: unknown[] = [];
    const ask = fixtureClient('http://127.0.0.1:1', async (url, options) => {
      asked.push(url, options?.method, JSON.parse(String(options?.body)));
      return new Response('{"phone":"7000"}');
    });
    assert.deepEqual(await ask('account', { level: '2' }), { phone: '7000' });
    assert.deepEqual(asked, [
      'http://127.0.0.1:1/fixture',
      'POST',
      { name: 'account', params: { level: '2' } },
    ]);
  });

  it('fails with what the service said', async () => {
    const ask = fixtureClient(
      'http://127.0.0.1:1',
      async () => new Response('no', { status: 500 }),
    );
    await assert.rejects(ask('account', {}), {
      code: 'fixture',
      message: 'story fixture "account" failed (500): no',
    });
  });
});
