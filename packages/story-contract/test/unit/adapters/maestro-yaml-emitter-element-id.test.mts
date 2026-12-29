import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { defaultSelectorStrategy } from '../../../src/adapters/default-selector-strategy.mts';
import { maestroYamlEmitter } from '../../../src/adapters/maestro-yaml-emitter.mts';
import type { Action, ExecutionPlan } from '../../../src/domain/ir.mts';
import {
  expectBelow,
  expectDisabled,
  expectNotVisible,
  expectSwitch,
  expectVisible,
  launch,
  scroll,
  setSwitch,
  swipe,
  tap,
  testId,
  text,
  type,
} from '../../../src/dsl/index.mts';

/** The commands of the flow the actions compile to: what follows its header. */
const emit = (actions: readonly Action[]): string => {
  const emitter = maestroYamlEmitter({
    selectors: defaultSelectorStrategy(),
    fixtureScript: '../fixtures/run.js',
    fixtureFlows: {},
    namespaces: null,
    storyScript: null,
  });
  const plan: ExecutionPlan = {
    storyId: 'card-001',
    area: 'card',
    namespace: null,
    fixture: null,
    scenario: 'S',
    slug: 's',
    scenarioHash: 'sha256:0',
    actions,
    requirements: [],
  };
  const flow = emitter.emit([plan]).find((file) => file.path === 'card/card-001--s.yaml');
  assert.ok(flow !== undefined);
  return new TextDecoder().decode(flow.bytes).split('\n---\n')[1] as string;
};

/** Maestro's flow variable that says whether a scroll's target was on screen already. */
const FOUND = 'output.storyContractExactCase';

const lines = (...yaml: string[]): string => [...yaml, ''].join('\n');

describe('MaestroYamlEmitter with an element id', () => {
  it('taps the element with the id, in the id’s own case, with no fallback to another case', () => {
    assert.equal(emit([tap(testId('pin-key-1'))]), lines('- tapOn:', '    id: (?-i)pin-key-1'));
  });

  it('writes the id to be meant literally, as Maestro reads an id as a regular expression', () => {
    assert.equal(
      emit([tap(testId('amount.usd[0]'))]),
      lines('- tapOn:', '    id: (?-i)amount\\.usd\\[0\\]'),
    );
  });

  it('taps the field with the id before typing into it', () => {
    assert.equal(
      emit([type('maria', testId('username-input'))]),
      lines('- tapOn:', '    id: (?-i)username-input', '- inputText: maria'),
    );
  });

  it('waits for the element with the id to show, with no check of its case after', () => {
    assert.equal(
      emit([expectVisible(testId('pin-key-1'))]),
      lines(
        '- extendedWaitUntil:',
        '    visible:',
        '      id: (?-i)pin-key-1',
        '    timeout: 15000',
      ),
    );
    assert.equal(
      emit([launch(), expectVisible(testId('pin-key-1'))]),
      lines(
        '- launchApp:',
        '    clearState: true',
        '- extendedWaitUntil:',
        '    visible:',
        '      id: (?-i)pin-key-1',
        '    timeout: 180000',
      ),
    );
  });

  it('checks the element with the id is absent, once the screen is still', () => {
    assert.equal(
      emit([expectNotVisible(testId('pin-error'))]),
      lines(
        '- waitForAnimationToEnd:',
        '    timeout: 5000',
        '- assertNotVisible:',
        '    id: (?-i)pin-error',
      ),
    );
  });

  it('checks an element below another, either of them by id', () => {
    assert.equal(
      emit([expectBelow(testId('usd-row'), text('Bitcoin'))]),
      lines(
        '- extendedWaitUntil:',
        '    visible:',
        '      id: (?-i)usd-row',
        '      below:',
        '        text: Bitcoin',
        '    timeout: 15000',
      ),
    );
    assert.equal(
      emit([expectBelow(text('Dollar'), testId('btc-row'))]),
      lines(
        '- extendedWaitUntil:',
        '    visible:',
        '      text: Dollar',
        '      below:',
        '        id: (?-i)btc-row',
        '    timeout: 15000',
      ),
    );
  });

  it('checks whether the element with the id is enabled', () => {
    assert.equal(
      emit([expectDisabled(testId('confirm'))]),
      lines('- assertVisible:', '    id: (?-i)confirm', '    enabled: false'),
    );
  });

  it('scrolls to the element with the id unless it shows already, with no second try in another case', () => {
    assert.equal(
      emit([scroll(testId('row-9'), 'up')]),
      lines(
        '- waitForAnimationToEnd:',
        '    timeout: 5000',
        `- evalScript: \${${FOUND} = false}`,
        '- runFlow:',
        '    when:',
        '      visible:',
        '        id: (?-i)row-9',
        '    commands:',
        `      - evalScript: \${${FOUND} = true}`,
        '- runFlow:',
        '    when:',
        `      "true": \${!${FOUND}}`,
        '    commands:',
        '      - scrollUntilVisible:',
        '          element:',
        '            id: (?-i)row-9',
        '          direction: UP',
        '          speed: 90',
        '          centerElement: true',
      ),
    );
  });

  it('swipes from the element with the id', () => {
    assert.equal(
      emit([swipe('right', testId('slider-handle'))]),
      lines('- swipe:', '    from:', '      id: (?-i)slider-handle', '    direction: RIGHT'),
    );
  });

  it('takes the element with the id for the switch itself: nothing to its left to tell it from', () => {
    assert.equal(
      emit([setSwitch(testId('pin-switch'), true, [tap(testId('pin-key-1'))])]),
      lines(
        '- waitForAnimationToEnd:',
        '    timeout: 5000',
        '- runFlow:',
        '    when:',
        '      visible:',
        '        id: (?-i)pin-switch',
        '        checked: false',
        '    commands:',
        '      - tapOn:',
        '          id: (?-i)pin-switch',
        '          checked: false',
        '      - tapOn:',
        '          id: (?-i)pin-key-1',
        '- extendedWaitUntil:',
        '    visible:',
        '      id: (?-i)pin-switch',
        '      checked: true',
        '    timeout: 15000',
      ),
    );
    assert.equal(
      emit([expectSwitch(testId('pin-switch'), false), expectSwitch(testId('pin-switch'))]),
      lines(
        '- extendedWaitUntil:',
        '    visible:',
        '      id: (?-i)pin-switch',
        '      checked: false',
        '    timeout: 15000',
        '- extendedWaitUntil:',
        '    visible:',
        '      id: (?-i)pin-switch',
        '    timeout: 15000',
      ),
    );
  });
});
