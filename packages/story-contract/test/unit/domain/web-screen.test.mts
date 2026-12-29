import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  belowOf,
  isBehindMessage,
  isThere,
  matchesOf,
  type ScreenNode,
  screenTexts,
  switchesOf,
} from '../../../src/domain/web-screen.mts';

const node = (fields: Partial<ScreenNode> & { texts: readonly string[] }): ScreenNode => ({
  id: '',
  box: { x: 0, y: 0, width: 100, height: 20 },
  at: { x: 50, y: 10 },
  clickable: false,
  enabled: true,
  checked: null,
  within: [],
  ...fields,
});

/** How many elements a pattern finds on a screen that reads the text. */
const patternFinds = (text: string, value: string) =>
  matchesOf([node({ texts: [text] })], { by: 'pattern', value }).nodes.length;

describe('matchesOf', () => {
  it('takes a pattern as a plain text too, and a line break for a space, as Maestro does', () => {
    assert.equal(patternFinds('Break sends (staging)', 'Break sends (staging)'), 1);
    assert.equal(patternFinds('Break sends staging', 'Break sends (staging)'), 1);
    assert.equal(patternFinds('break sends (staging)', 'Break sends (staging)'), 0);
    assert.equal(patternFinds('Two\nlines', 'Two lines'), 1);
    assert.equal(patternFinds('Two\nlines (more)', 'Two lines (more)'), 1);
    assert.equal(
      matchesOf([node({ texts: ['Two\nlines'] })], { by: 'text', value: 'Two lines' }).nodes.length,
      1,
    );
  });

  it('matches the whole text, whatever its case, and says when only the case differs', () => {
    const nodes = [node({ texts: ['Send'] }), node({ texts: ['Send Bitcoin'] })];
    assert.deepEqual(matchesOf(nodes, { by: 'text', value: 'Send' }), {
      nodes: [nodes[0]],
      caseDiffers: false,
    });
    assert.deepEqual(matchesOf(nodes, { by: 'text', value: 'send' }), {
      nodes: [nodes[0]],
      caseDiffers: true,
    });
    assert.deepEqual(matchesOf(nodes, { by: 'text', value: 'Receive' }), {
      nodes: [],
      caseDiffers: false,
    });
  });

  it('prefers the text in the case the story has over one in another case', () => {
    const heading = node({ texts: ['Security and Privacy'] });
    const row = node({ texts: ['Security and privacy'] });
    const found = matchesOf([heading, row], { by: 'text', value: 'Security and privacy' });
    assert.deepEqual(found, { nodes: [row], caseDiffers: false });
  });

  it('takes a text literally and a pattern as a regular expression over the whole text', () => {
    const nodes = [node({ texts: ['$1.00 (+)'] }), node({ texts: ['Step 1\nof 3'] })];
    assert.equal(matchesOf(nodes, { by: 'label', value: '$1.00 (+)' }).nodes.length, 1);
    assert.equal(matchesOf(nodes, { by: 'pattern', value: 'Step.*' }).nodes.length, 1);
    assert.equal(matchesOf(nodes, { by: 'pattern', value: 'Step' }).nodes.length, 0);
  });

  it('never warns of the case of a pattern, which is case-blind by itself', () => {
    const nodes = [node({ texts: ['LOCAL'] })];
    assert.deepEqual(matchesOf(nodes, { by: 'pattern', value: '^Local$' }), {
      nodes,
      caseDiffers: false,
    });
  });

  it('finds an element by its id alone', () => {
    const field = node({ texts: ['Phone'], id: 'telephoneNumber' });
    assert.deepEqual(matchesOf([field], { by: 'id', value: 'telephoneNumber' }).nodes, [field]);
    assert.deepEqual(matchesOf([field], { by: 'text', value: 'telephoneNumber' }).nodes, []);
  });

  it('holds an element id to its case, and one a flow file names to none, as Maestro does', () => {
    const key = node({ texts: [], id: 'pin-key-1' });
    assert.deepEqual(matchesOf([key], { by: 'id', value: 'Pin-Key-1' }), {
      nodes: [],
      caseDiffers: false,
    });
    assert.deepEqual(matchesOf([key], { by: 'flowId', value: 'Pin-Key-1' }), {
      nodes: [key],
      caseDiffers: false,
    });
  });

  it('reads a text whose spaces are drawn as other spaces, or wrapped at its ends', () => {
    const nodes = [node({ texts: [' 1\u00a0000 sats '] })];
    assert.equal(matchesOf(nodes, { by: 'text', value: '1 000 sats' }).nodes.length, 1);
  });

  it('leaves out what is not in view, and an element around another match', () => {
    const hidden = node({ texts: ['Send'], at: null });
    const button = node({ texts: ['Send'], clickable: true });
    const title = node({ texts: ['Send'], within: [1] });
    assert.deepEqual(matchesOf([hidden, button, title], { by: 'text', value: 'Send' }).nodes, [
      title,
    ]);
  });

  it('puts what takes a tap first', () => {
    const title = node({ texts: ['Settings'] });
    const tab = node({ texts: ['Settings'], clickable: true });
    assert.deepEqual(matchesOf([title, tab], { by: 'text', value: 'Settings' }).nodes, [
      tab,
      title,
    ]);
  });
});

const at = (texts: string[], y: number) =>
  node({ texts, box: { x: 0, y, width: 100, height: 20 } });

describe('isBehindMessage', () => {
  const paste = { by: 'text', value: 'Paste' } as const;
  const covered = node({ texts: ['Paste'], at: null, behindMessage: true });

  it('is so when the one a tap goes to is covered by a message, whatever else reads the same', () => {
    assert.equal(isBehindMessage([covered, node({ texts: ['Paste'] })], paste), true);
    assert.equal(isBehindMessage([node({ texts: ['Paste'] }), covered], paste), false);
    assert.equal(isBehindMessage([node({ texts: ['Copy'] })], paste), false);
  });
});

describe('isThere', () => {
  const error = { by: 'text', value: 'Error' } as const;
  const covered = node({ texts: ['Error'], at: null, behindMessage: true });

  it('counts what only a message covers, and not what is out of view', () => {
    assert.equal(isThere([covered], error, null), true);
    assert.equal(isThere([node({ texts: ['Error'], at: null })], error, null), false);
  });

  it('looks under an anchor when there is one', () => {
    const nodes = [at(['Top'], 100), { ...covered, box: { x: 0, y: 200, width: 1, height: 1 } }];
    assert.equal(isThere(nodes, error, { by: 'text', value: 'Top' }), true);
    assert.equal(isThere(nodes, { by: 'text', value: 'Top' }, error), false);
  });
});

describe('belowOf', () => {
  it('answers the target nearest below the anchor', () => {
    const nodes = [at(['On'], 0), at(['Region'], 50), at(['On'], 300), at(['On'], 80)];
    const found = belowOf(nodes, { by: 'text', value: 'On' }, { by: 'text', value: 'Region' });
    assert.deepEqual(found, nodes[3]);
  });

  it('answers null with no anchor on screen, or nothing below it', () => {
    const nodes = [at(['On'], 0), at(['Region'], 50)];
    const on = { by: 'text', value: 'On' } as const;
    assert.equal(belowOf(nodes, on, { by: 'text', value: 'Region' }), null);
    assert.equal(belowOf(nodes, on, { by: 'text', value: 'Nothing' }), null);
  });
});

describe('switchesOf', () => {
  it('finds the switch by its label, never the title that reads the same', () => {
    const title = node({ texts: ['Lock'] });
    const lock = node({ texts: ['Lock'], checked: false });
    assert.deepEqual(switchesOf([title, lock], { by: 'text', value: 'Lock' }), [lock]);
  });
});

describe('screenTexts', () => {
  it('lists what is in view once, in order', () => {
    const nodes = [
      node({ texts: ['Home'] }),
      node({ texts: ['Home', ''] }),
      node({ texts: ['Below'], at: null }),
      node({ texts: ['Send'] }),
    ];
    assert.deepEqual(screenTexts(nodes), ['Home', 'Send']);
  });
});
