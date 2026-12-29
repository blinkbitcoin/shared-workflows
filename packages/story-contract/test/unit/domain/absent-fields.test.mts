/* What the phone's network answers for a field the backend under test does not have. */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { answerForAbsent } from '../../../src/domain/absent-fields.mts';

const ABSENT = ['cardHolder', 'welcomeProfile'];
const NOT_SEEN = [
  { message: 'PersistedQueryNotFound', extensions: { code: 'PERSISTED_QUERY_NOT_FOUND' } },
];
const persisted = (sha256Hash: string, query?: string) =>
  JSON.stringify({ query, extensions: { persistedQuery: { sha256Hash } } });

describe('a request that names an absent field', () => {
  it('is refused as a GraphQL error, naming each such field', () => {
    const query = '{ me { cardHolder { id } welcomeProfile { id } } }';
    assert.deepEqual(answerForAbsent(JSON.stringify({ query }), ABSENT), {
      data: null,
      errors: ABSENT.map((field) => ({
        message: `The backend under test has no field "${field}"`,
        extensions: { code: 'GRAPHQL_VALIDATION_FAILED' },
      })),
    });
  });

  it('is asked for in full every time the app sends its hash alone', () => {
    assert.deepEqual(answerForAbsent(persisted('absent-1'), ABSENT), { errors: NOT_SEEN });
    assert.partialDeepStrictEqual(
      answerForAbsent(persisted('absent-1', '{ cardHolder }'), ABSENT),
      {
        data: null,
      },
    );
    assert.deepEqual(answerForAbsent(persisted('absent-1'), ABSENT), { errors: NOT_SEEN });
  });
});

describe('a request the backend can answer', () => {
  it('goes through', () => {
    assert.equal(answerForAbsent(JSON.stringify({ query: '{ me { id } }' }), ABSENT), null);
  });

  it('goes through when a name only starts like an absent field’s', () => {
    assert.equal(answerForAbsent(JSON.stringify({ query: '{ cardHolders }' }), ABSENT), null);
  });

  it('goes through by its hash alone, once the app sent it in full', () => {
    assert.deepEqual(answerForAbsent(persisted('known-1'), ABSENT), { errors: NOT_SEEN });
    assert.equal(answerForAbsent(persisted('known-1', '{ me }'), ABSENT), null);
    assert.equal(answerForAbsent(persisted('known-1'), ABSENT), null);
  });
});

describe('what is no GraphQL request', () => {
  const bodies: [what: string, body: unknown][] = [
    ['no body', undefined],
    ['a body that is not text', new Uint8Array(1)],
    ['text that is not JSON', 'plain'],
    ['JSON that holds nothing', 'null'],
    ['JSON with neither a query nor a hash', '{}'],
  ];
  for (const [what, body] of bodies)
    it(`goes through: ${what}`, () => {
      assert.equal(answerForAbsent(body, ABSENT), null);
    });

  it('is not looked at when the backend has every field', () => {
    assert.equal(answerForAbsent(persisted('any'), []), null);
  });
});
