import assert from 'node:assert/strict';
import { listeners, phone, store, storyPhone, strict } from '../../../src/web-app/phone/phone.ts';

it('is where a story puts it', () => {
  storyPhone.setLocation?.({ latitude: 1, longitude: 2 });
  assert.deepEqual(phone.location, { latitude: 1, longitude: 2 });
});

it('is where it was, with what was copied, after the app starts again', () => {
  phone.clipboard = 'copied';
  storyPhone.setLocation?.({ latitude: 1, longitude: 2 });
  Reflect.deleteProperty(globalThis, 'webPhone');
  jest.isolateModules(() => {
    const again = require('../../../src/web-app/phone/phone.ts').phone as typeof phone;
    assert.deepEqual([again.clipboard, again.location], ['copied', { latitude: 1, longitude: 2 }]);
    assert.deepEqual(again.opened, []);
  });
});

it('keeps each area of the storage apart', () => {
  localStorage.clear();
  const [one, other] = [store('one'), store('other')];
  one.set('a', '1');
  other.set('b', '2');
  assert.deepEqual([one.get('a'), one.get('b'), one.keys()], ['1', null, ['a']]);
  one.delete('a');
  assert.deepEqual([one.keys(), other.keys()], [[], ['b']]);
});

it('fails by name on what a stand-in does not have, and not on what React looks for', () => {
  const library = strict('a-library', { known: 1 }) as Record<string | symbol, unknown>;
  assert.equal(library.known, 1);
  assert.equal(library.then, undefined);
  assert.equal(library[Symbol.iterator], undefined);
  assert.throws(() => library.unknown, /a-library.unknown has no stand-in in the web build/);
});

it('tells every listener that has not left', () => {
  const heard: string[] = [];
  const event = listeners<string>();
  const first = event.add((value) => heard.push(`first ${value}`));
  event.add((value) => heard.push(`second ${value}`));
  event.tell('a');
  first.remove();
  event.tell('b');
  assert.deepEqual(heard, ['first a', 'second a', 'second b']);
});
