import { fail } from '../../domain/errors.mts';
import type { FixtureParams } from '../../domain/ir.mts';

/** Where the fixture service listens unless told (`story-contract fixtures`). */
export const FIXTURES_URL = 'http://127.0.0.1:4010';

/** Asks the fixture service for a fixture, as the fixture script does from a phone's flow. */
export const fixtureClient =
  (url: string, request: typeof fetch) =>
  async (name: string, params: FixtureParams): Promise<unknown> => {
    const response = await request(`${url}/fixture`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name, params }),
    });
    const body = await response.text();
    return response.ok
      ? (JSON.parse(body) as unknown)
      : fail('fixture', `story fixture "${name}" failed (${response.status}): ${body}`);
  };
