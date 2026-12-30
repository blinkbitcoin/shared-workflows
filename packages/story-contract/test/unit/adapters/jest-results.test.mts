import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { jestVerdicts } from '../../../src/adapters/jest-results.mts';

const file = (assertionResults: readonly object[], message = '', status = 'passed') => ({
  name: '/app/a.story.spec.tsx',
  status,
  message,
  assertionResults,
});

const verdict = (result: object) =>
  jestVerdicts(JSON.stringify({ testResults: [result] }), 'r.json').get('/app/a.story.spec.tsx');

const test = (status: string, title = 'send-001: Pay', failureMessages: unknown = []) => ({
  status,
  title,
  failureMessages,
});

describe('jestVerdicts', () => {
  it('says a story that passed is green', () => {
    assert.deepEqual(verdict(file([test('passed')])), { status: 'green', reason: '' });
  });

  it('says why a story is red, without colours and stack', () => {
    const message =
      'Error: \u001b[31mnot on screen\u001b[39m: "Sent"\nat step 4: see("Sent")\n    at Driver.see (/app/driver.ts:10:5)\n    at new Promise (<anonymous>)';
    assert.deepEqual(verdict(file([test('failed', 'send-001: Pay', [message])])), {
      status: 'red',
      reason: 'Error: not on screen: "Sent"\nat step 4: see("Sent")',
    });
    assert.deepEqual(verdict(file([test('failed', 'send-001: Pay', null)])), {
      status: 'red',
      reason: '',
    });
  });

  it('gives a skipped story its reason', () => {
    const title = 'send-001: Pay [needs a physical phone: camera (scan)]';
    assert.deepEqual(verdict(file([test('pending', title)])), {
      status: 'skipped',
      reason: 'needs a physical phone: camera (scan)',
    });
    assert.equal(verdict(file([test('pending')]))?.reason, 'send-001: Pay');
  });

  it('says a file that did not load is red, with what Jest said of it', () => {
    assert.deepEqual(verdict(file([], 'Cannot find module "x"\n')), {
      status: 'red',
      reason: 'Cannot find module "x"',
    });
    assert.equal(verdict(file([]))?.reason, 'Jest ran no test in this file');
  });

  it('says a file that failed around its story is red, whatever the story itself did', () => {
    assert.deepEqual(verdict(file([test('passed')], 'afterAll: the socket was open\n', 'failed')), {
      status: 'red',
      reason: 'afterAll: the socket was open',
    });
    assert.deepEqual(verdict(file([test('pending')], '', 'failed')), {
      status: 'red',
      reason: 'Jest failed this file, not its story',
    });
  });

  it('refuses a file that is not a report', () => {
    assert.throws(() => jestVerdicts('{}', 'r.json'), {
      message: "r.json is not a report of Jest's",
    });
  });
});
