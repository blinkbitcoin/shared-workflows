/* What an app's tests of its own stand-ins use. */
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { closeServers, serve } from '../../../src/jest/phone/testing';

afterEach(closeServers);

it('a server for a test is on this computer alone, and nobody beside it reaches it', async () => {
  let server = null as unknown as Server;
  const port = await serve(
    (_request, response) => void response.end('here'),
    (made) => {
      server = made;
    },
  );
  expect(server.address()).toMatchObject({ address: '127.0.0.1', port } as AddressInfo);
  expect(await (await fetch(`http://localhost:${port}/`)).text()).toBe('here');
});
