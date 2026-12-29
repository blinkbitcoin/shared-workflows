// biome-ignore-all lint/suspicious/noTemplateCurlyInString: a flow's own `${…}`, for Maestro's JavaScript
import assert from 'node:assert/strict';
import path from 'node:path';
import { describe, it } from 'node:test';
import { defaultSelectorStrategy } from '../../../../src/adapters/default-selector-strategy.mts';
import {
  type WebRunnerOptions,
  webFlowRunner,
} from '../../../../src/adapters/web/web-flow-runner.mts';
import type { Action } from '../../../../src/domain/ir.mts';
import { toText } from '../../../../src/domain/text.mts';
import { memoryFileSystem } from '../../../support/fakes.mts';
import { FakePhone, textNode } from '../../../support/web-phone.mts';
import { planOf } from '../../../support/web-plan.mts';

const see = (value: string): Action => ({
  kind: 'expectVisible',
  target: { kind: 'text', value },
});
const OPEN: Action = { kind: 'launch', clearState: true };

type Flows = Readonly<Record<string, readonly Action[]>>;

const setUp = (flows: Flows, options: Partial<WebRunnerOptions> = {}) => {
  const fs = memoryFileSystem({
    'flows/account.yaml': 'appId: x\n---\n- inputText: ${output.account.phone}\n',
  });
  for (const [name, actions] of Object.entries(flows))
    fs.files.set(
      path.resolve(`${name}.json`),
      new TextEncoder().encode(JSON.stringify(planOf(actions))),
    );
  const phones: FakePhone[] = [];
  const shop = { closed: 0 };
  const runner = webFlowRunner({
    fs,
    selectors: defaultSelectorStrategy(),
    shop: async () => ({
      phone: () => {
        const phone = new FakePhone([textNode('Home')]);
        phones.push(phone);
        return phone;
      },
      close: async () => {
        shop.closed += 1;
      },
    }),
    ask: async () => ({ phone: '7000' }),
    fixtureFlows: { account: 'flows/account.yaml' },
    workers: 2,
    exclusive: [],
    artifacts: 'artifacts',
    shots: null,
    refused: new Set(),
    ...options,
  });
  const files = Object.keys(flows).map((name) => ({ name, file: `${name}.json` }));
  return { fs, phones, shop, run: () => runner.run(files) };
};

const account = (params: Record<string, string>): Action[] => [
  { kind: 'runFixture', name: 'account', params },
];

describe('webFlowRunner', () => {
  it('plays each flow on a phone of its own, and closes them all', async () => {
    const { phones, shop, run } = setUp({ a: [OPEN, see('Home')], b: [see('home')], c: [OPEN] });
    const verdicts = await run();
    const green = { passed: true, message: '', infrastructure: false };
    assert.deepEqual(Object.fromEntries(verdicts), {
      a: { ...green, warnings: [] },
      b: {
        ...green,
        warnings: ['home is on screen only in another case: matched ignoring case'],
      },
      c: { ...green, warnings: [] },
    });
    assert.equal(phones.length, 3);
    assert.ok(phones.every((phone) => phone.did('close')));
    assert.equal(shop.closed, 1);
  });

  it('says which step failed, and keeps the picture, the texts and the log', async () => {
    const { fs, run } = setUp({ a: [OPEN, see('Send'), see('Home')] });
    const verdict = (await run()).get('a');
    assert.deepEqual(verdict, {
      passed: false,
      message:
        '"Send" is not on screen; on screen: Home (step 2 of 3, expectVisible {"target":{"kind":"text","value":"Send"}})',
      infrastructure: false,
      artifacts: 'artifacts/a',
      warnings: [],
    });
    const kept = (file: string) => toText(fs.files.get(`artifacts/a/${file}`) as Uint8Array);
    assert.equal(kept('console.log'), 'log: started\n');
    assert.equal(kept('screen.txt'), 'Home\n');
    assert.equal(fs.files.get('artifacts/a/screen.png')?.length, 3);
  });

  it('tells a browser that failed from a story that did, and keeps its log', async () => {
    const broken = new FakePhone();
    broken.broken = true;
    const { fs, run } = setUp(
      { a: [see('Home')] },
      { shop: async () => ({ phone: () => broken, close: async () => {} }) },
    );
    assert.equal((await run()).get('a')?.infrastructure, true);
    assert.deepEqual(await fs.list('artifacts/a'), ['console.log']);
  });

  it('takes a page its server refused for the server’s failure', async () => {
    const phone = new FakePhone();
    phone.open = async () => {
      throw new Error('the app’s page answered 502: http://localhost:8083/');
    };
    const { run } = setUp(
      { a: [OPEN] },
      { shop: async () => ({ phone: () => phone, close: async () => {} }) },
    );
    assert.equal((await run()).get('a')?.infrastructure, true);
  });

  it('never takes a story that failed for a browser that did, whatever the screen reads', async () => {
    const texts = ['The channel has been closed', 'crashed', 'fetch failed'];
    const phone = new FakePhone(texts.map((text) => textNode(text)));
    const { run } = setUp(
      { a: [see('Home')] },
      { shop: async () => ({ phone: () => phone, close: async () => {} }) },
    );
    const verdict = (await run()).get('a');
    assert.match(String(verdict?.message), /has been closed/);
    assert.equal(verdict?.infrastructure, false);
  });

  it('tells what each phone was kept from, once each', async () => {
    const refused = new Set<string>();
    const { run } = setUp({ a: [OPEN], b: [OPEN] }, { refused });
    await run();
    assert.deepEqual([...refused], ['https://outside.example']);
  });

  it('runs a fixture and the flow after it, which reads the answer', async () => {
    const { phones, run } = setUp({
      a: [{ kind: 'runFixture', name: 'account', params: {} }],
      b: [{ kind: 'runFixture', name: 'user', params: {} }],
    });
    await run();
    assert.deepEqual(phones.map(({ done }) => done).toSorted(), [
      ['close'],
      ['type 7000', 'close'],
    ]);
  });

  it('keeps a picture of the last screen of each run of checks, when asked', async () => {
    const { fs, run } = setUp(
      { a: [OPEN, see('Home'), see('Home'), { kind: 'back' }, see('Home')] },
      { shots: 'shots' },
    );
    await run();
    assert.deepEqual(await fs.list('shots'), ['a/03.png', 'a/05.png']);
  });

  it('plays flows that take the one of something one at a time, after the rest', async () => {
    const log: string[] = [];
    const { run } = setUp(
      {
        a: account({ username: 'sam' }),
        b: account({ username: 'sam', kind: 'other' }),
        c: account({ username: 'sam' }),
        d: account({}),
        e: [{ kind: 'runFixture', name: 'user', params: { username: 'sam' } }],
      },
      {
        exclusive: [{ fixture: 'account', param: 'username', unless: { kind: 'other' } }],
        ask: async (name, params) => {
          const alone = name === 'account' && params.username !== undefined && !params.kind;
          log.push(alone ? 'alone starts' : 'shared');
          await new Promise((resume) => setTimeout(resume, 5));
          if (alone) log.push('alone ends');
          return { phone: '7000' };
        },
      },
    );
    await run();
    assert.deepEqual(log, [
      'shared',
      'shared',
      'shared',
      'alone starts',
      'alone ends',
      'alone starts',
      'alone ends',
    ]);
  });
});
