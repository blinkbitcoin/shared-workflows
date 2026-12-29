import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { StoryContractError } from '../../../src/domain/errors.mts';
import { parseOverride } from '../../../src/domain/override.mts';

const FILE = 'send-001--pay.yaml';
const HASH = `sha256:${'a'.repeat(64)}`;
const TAP = { kind: 'tap', target: { kind: 'text', value: 'Send' } };
const ID = { kind: 'testId', value: 'pin-key-1' };
/** A switch set on, with what the app asks for after its tap. */
const after = (value: unknown) => ({ kind: 'setSwitch', target: ID, on: true, after: value });

const invalid = (fragment: string) => (error: unknown) =>
  error instanceof StoryContractError &&
  error.code === 'invalid-override' &&
  error.message.startsWith(`${FILE}: `) &&
  error.message.includes(fragment);

describe('parseOverride', () => {
  it('reads the hash, the actions and the requirements', () => {
    assert.deepEqual(
      parseOverride(FILE, { hash: HASH, requires: ['physical-device:camera'], actions: [TAP] }),
      {
        file: FILE,
        hash: HASH,
        actions: [TAP],
        requirements: [{ kind: 'physical-device:camera', reason: `override ${FILE}` }],
      },
    );
    assert.deepEqual(parseOverride(FILE, { hash: HASH, actions: [TAP] }).requirements, []);
  });

  it('fails naming the file and what is wrong', () => {
    const cases: [unknown, string][] = [
      [null, 'expected a mapping'],
      [[TAP], 'expected a mapping'],
      [{ actions: [TAP] }, 'needs the scenario hash'],
      [{ hash: 'md5:x', actions: [TAP] }, 'needs the scenario hash'],
      [{ hash: HASH }, 'needs at least one action'],
      [{ hash: HASH, actions: TAP }, 'actions must be a list'],
      [{ hash: HASH, actions: ['tap'] }, 'action 1 must be a mapping'],
      [{ hash: HASH, actions: [{ kind: 'teleport' }] }, 'action 1 has an unknown kind "teleport"'],
      [{ hash: HASH, actions: [TAP, { kind: 'type', text: 'x' }] }, 'action 2 (type) needs target'],
      [{ hash: HASH, actions: [TAP], requires: 'backend:card' }, 'requires must be a list'],
    ];
    for (const [raw, fragment] of cases)
      assert.throws(() => parseOverride(FILE, raw), invalid(fragment), fragment);
    assert.throws(
      () => parseOverride(FILE, { hash: HASH, actions: [TAP], requires: ['camera'] }),
      (error: unknown) => error instanceof StoryContractError && error.code === 'config',
    );
  });

  it('takes an element id wherever an action names an element, and null where it may name none', () => {
    const actions = [
      { kind: 'tap', target: ID },
      { kind: 'type', text: '1', target: ID },
      { kind: 'type', text: '1', target: null },
      { kind: 'expectVisible', target: ID },
      { kind: 'expectNotVisible', target: ID },
      { kind: 'expectBelow', target: ID, anchor: ID },
      { kind: 'expectEnabled', target: ID, enabled: true },
      { kind: 'scroll', until: ID },
      { kind: 'scroll', until: null },
      { kind: 'swipe', from: ID, direction: 'left' },
      { kind: 'swipe', from: null, direction: 'left' },
      { kind: 'setSwitch', target: ID, on: true },
      { kind: 'setSwitch', target: ID, on: true, after: [{ kind: 'tap', target: ID }] },
      { kind: 'expectSwitch', target: ID, on: null },
    ];
    assert.deepEqual(parseOverride(FILE, { hash: HASH, actions }).actions, actions);
  });

  it('fails on a selector that is none, naming the action, its field and the kinds there are', () => {
    const selector =
      'a selector, { kind: text | dynamicText | textStartsWith | textMatches | dynamicTextMatches | a11yLabel | testId | designId, value: "…" }';
    const cases: [unknown, string][] = [
      [{ kind: 'tap', target: { kind: 'testId' } }, `action 1 (tap): target must be ${selector}`],
      // What YAML makes of an unquoted number: no text.
      [{ kind: 'tap', target: { kind: 'testId', value: 1 } }, 'action 1 (tap): target must be a'],
      [{ kind: 'tap', target: { kind: 'id', value: 'x' } }, 'action 1 (tap): target must be a'],
      [{ kind: 'tap', target: 'pin-key-1' }, 'action 1 (tap): target must be a selector'],
      [{ kind: 'tap', target: null }, 'action 1 (tap): target must be a selector'],
      [
        { kind: 'expectBelow', target: ID, anchor: { kind: 'testId' } },
        'action 1 (expectBelow): anchor must be a selector',
      ],
      [
        { kind: 'type', text: 'x', target: 3 },
        `action 1 (type): target must be null or ${selector}`,
      ],
      [
        { kind: 'scroll', until: { kind: 'testId', value: 1 } },
        'action 1 (scroll): until must be null or a selector',
      ],
      [
        { kind: 'swipe', from: 'handle', direction: 'left' },
        'action 1 (swipe): from must be null or a selector',
      ],
    ];
    for (const [action, fragment] of cases)
      assert.throws(
        () => parseOverride(FILE, { hash: HASH, actions: [action] }),
        invalid(fragment),
        fragment,
      );
  });

  it('holds what a switch asks for after its tap to the same rules', () => {
    const cases: [unknown, string][] = [
      [after(TAP), 'action 2 (setSwitch): after must be a list'],
      [after(['tap']), 'action 2, after 1 must be a mapping'],
      [after([TAP, { kind: 'teleport' }]), 'action 2, after 2 has an unknown kind "teleport"'],
      [after([{ kind: 'tap' }]), 'action 2, after 1 (tap) needs target'],
      [
        after([{ kind: 'tap', target: { kind: 'testId' } }]),
        'action 2, after 1 (tap): target must be a selector',
      ],
    ];
    for (const [action, fragment] of cases)
      assert.throws(
        () => parseOverride(FILE, { hash: HASH, actions: [TAP, action] }),
        invalid(fragment),
        fragment,
      );
  });
});
