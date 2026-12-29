/*
 * A network fault that answers a request itself, as the phone applies it: what the story
 * proxy does for an app on an emulator (test/unit/adapters/story-proxy.test.mts holds that half).
 */
import { Platform } from 'react-native';

import { breakNetwork } from '../../../src/jest/phone/system';
import { closeServers, outOfTheBox, serve } from '../../../src/jest/phone/testing';

const asking = async (operationName: string) => {
  const port = await serve((_request, response) => response.end('"the backend"'));
  return fetch(`http://localhost:${port}/graphql`, {
    method: 'POST',
    body: JSON.stringify({ operationName }),
  });
};

describe(`a network fault that answers, on ${Platform.OS}`, () => {
  beforeEach(outOfTheBox);
  afterEach(closeServers);

  it('answers the request it names with what it holds, as the backend would have', async () => {
    const answer = { data: { orderCancel: { errors: [{ code: 'ALREADY_SENT' }] } } };
    breakNetwork(['too-late'], [{ operations: ['orderCancel'], effect: 'answer', answer }]);
    const response = await asking('orderCancel');
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/json');
    expect(await response.json()).toEqual(answer);
  });

  it('answers nothing once the fault is off', async () => {
    breakNetwork([], []);
    expect(await (await asking('orderCancel')).json()).toBe('the backend');
  });
});
