import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import { type StubRequest, startOpenAiStub, stubHandler, systemPrompt } from '../../src/lib/openai-stub.mts';

test('the stub records each request and answers it with the reply for its body', async () => {
  const stub = await startOpenAiStub((body) => ({
    status: body.model === 'bad' ? 500 : 200,
    content: `for ${body.model}`,
  }));
  try {
    assert.match(stub.baseUrl, /^http:\/\/127\.0\.0\.1:\d+\/v1$/);
    const ask = (model: string) =>
      fetch(`${stub.baseUrl}/chat/completions`, { method: 'POST', body: JSON.stringify({ model }) }).then(
        async (r) => ({
          status: r.status,
          json: await r.json(),
        }),
      );
    assert.deepEqual(await ask('m'), { status: 200, json: { choices: [{ message: { content: 'for m' } }] } });
    assert.equal((await ask('bad')).status, 500);
    assert.deepEqual(stub.requests, [
      { url: '/v1/chat/completions', body: { model: 'm' } },
      { url: '/v1/chat/completions', body: { model: 'bad' } },
    ]);
  } finally {
    await stub.close();
  }
});

test('systemPrompt is the system message, or empty without one', () => {
  assert.equal(
    systemPrompt({
      messages: [
        { role: 'user', content: 'u' },
        { role: 'system', content: 's' },
      ],
    }),
    's',
  );
  assert.equal(systemPrompt({ messages: [{ role: 'user', content: 'u' }] }), '');
  assert.equal(systemPrompt({}), '');
});

test('a request to /messages is answered in the shape of Anthropic Messages', async () => {
  const stub = await startOpenAiStub((body) => ({ status: 200, content: `for ${body.model}` }));
  try {
    const answer = await fetch(`${stub.baseUrl}/messages`, { method: 'POST', body: JSON.stringify({ model: 'c' }) });
    assert.equal(answer.status, 200);
    assert.deepEqual(await answer.json(), {
      type: 'message',
      role: 'assistant',
      stop_reason: 'end_turn',
      content: [{ type: 'text', text: 'for c' }],
    });
  } finally {
    await stub.close();
  }
});

test('a body that is not JSON gets 400 and is not passed to the reply', async () => {
  let asked = 0;
  const stub = await startOpenAiStub(() => {
    asked += 1;
    return { status: 200, content: '' };
  });
  try {
    const answer = await fetch(`${stub.baseUrl}/chat/completions`, { method: 'POST', body: 'not json' });
    assert.equal(answer.status, 400);
    assert.deepEqual(await answer.json(), { error: { message: 'the request body is not JSON' } });
    assert.equal(asked, 0);
    assert.deepEqual(stub.requests, []);
  } finally {
    await stub.close();
  }
});

test('stubHandler answers through any server, recording into the list it is given', async () => {
  const { createServer } = await import('node:http');
  const requests: StubRequest[] = [];
  const server = createServer(stubHandler(() => ({ status: 201, content: 'x' }), requests));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const answer = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/v1/chat/completions`, {
      method: 'POST',
      body: '{}',
    });
    assert.equal(answer.status, 201);
    assert.deepEqual(requests, [{ url: '/v1/chat/completions', body: {} }]);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
