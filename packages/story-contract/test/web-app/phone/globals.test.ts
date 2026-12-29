import { soon } from '../page.ts';

const load = () => {
  jest.resetModules();
  require('../../../src/web-app/phone/globals.ts');
};
const page = globalThis as Record<string, unknown>;

it('are Node’s, for the libraries that count on them', async () => {
  const { process: before, setImmediate: own } = globalThis;
  page.setImmediate = undefined;
  page.process = undefined;
  load();
  const { env, nextTick } = globalThis.process;
  expect([page.global, env.NODE_ENV]).toEqual([globalThis, 'development']);
  expect(Buffer.from('a').toString('hex')).toBe('61');
  const heard: string[] = [];
  nextTick((what: string) => heard.push(what), 'next');
  setImmediate((what: string) => heard.push(what), 'then');
  await soon();
  expect(heard).toEqual(['next', 'then']);
  page.process = before;
  page.setImmediate = own;
});

it('leave what is there: the environment, and a way to run something at once', () => {
  const own = () => {};
  const { process: before, setImmediate: was } = globalThis;
  page.process = { env: { NODE_ENV: 'test' } };
  page.setImmediate = own;
  load();
  expect([globalThis.process.env.NODE_ENV, page.setImmediate]).toEqual(['test', own]);
  page.process = before;
  page.setImmediate = was;
});
