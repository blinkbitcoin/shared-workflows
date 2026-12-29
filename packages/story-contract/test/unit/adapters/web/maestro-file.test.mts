import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  commandOf,
  fieldsOf,
  known,
  numberOf,
  pointIn,
  readFlow,
} from '../../../../src/adapters/web/maestro-file.mts';

describe('a Maestro flow file', () => {
  it('is a header that names the app, and a list of commands', () => {
    assert.deepEqual(readFlow('a.yaml', 'appId: x\ntags: [a]\n---\n- back\n'), ['back']);
    for (const text of ['', '- back\n', 'appId: x\n', 'appId: x\n---\nback: 1\n'])
      assert.throws(() => readFlow('a.yaml', text), { code: 'config' }, text);
    assert.throws(() => readFlow('a.yaml', 'appId: x\nenv: { A: b }\n---\n- back\n'), {
      code: 'unsupported',
    });
    assert.throws(() => readFlow('a.yaml', 'appId: x\n---\n- "back\n'), /a\.yaml is no YAML: /);
  });

  it('has one command to an item', () => {
    assert.deepEqual(commandOf('back'), ['back', null]);
    assert.deepEqual(commandOf({ tapOn: 'Send' }), ['tapOn', 'Send']);
    assert.deepEqual(commandOf(3)[0], '');
    assert.throws(() => commandOf({ tapOn: 'a', back: 1 }), /one command at a time: tapOn, back/);
    assert.throws(() => commandOf({ tapOn: null }), /"tapOn" says nothing/);
  });

  it('reads fields, points and numbers, or names what it cannot', () => {
    assert.deepEqual([fieldsOf(null), fieldsOf('a'), fieldsOf({ a: 1 })], [{}, {}, { a: 1 }]);
    assert.deepEqual(known('swipe', { a: 1 }, ['a']), { a: 1 });
    const box = { x: 10, y: 20, width: 100, height: 200 };
    assert.deepEqual(pointIn(' 50% , 25.5%', box), { x: 60, y: 71 });
    for (const point of ['10,10', '50%', '101%,5%', '-5%,5%', undefined])
      assert.throws(() => pointIn(point, box), { code: 'unsupported' }, String(point));
    assert.deepEqual(
      [numberOf('n', undefined), numberOf('n', null), numberOf('n', '5')],
      [undefined, undefined, 5],
    );
    for (const value of ['long', { a: 1 }])
      assert.throws(() => numberOf('n', value), { code: 'unsupported' });
  });
});
