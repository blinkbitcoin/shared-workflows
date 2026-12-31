import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { PhoneShop } from '../../../src/adapters/web/web-flow-runner.mts';
import { runCli } from '../../../src/cli/run.mts';
import { toText } from '../../../src/domain/text.mts';
import type { WebConfig } from '../../../src/domain/web-config.mts';
import type { ScreenNode } from '../../../src/domain/web-screen.mts';
import { contractRuntime, CLI_DIR as DIR } from '../../support/contract.mts';
import { ok, scriptedRunner } from '../../support/fakes.mts';
import { FakePhone, textNode } from '../../support/web-phone.mts';

const READY = 'settings-044--a-trial-account-has-no-login-methods-group';
const web = { url: 'http://localhost:8083', workers: 1 };
/** Everything the fixture story taps and looks for. */
const EVERYTHING = ['Home', 'Settings', 'Account', 'Preferences'].map((text) => textNode(text));

const setUp = async (contract: Record<string, unknown> = { web }) => {
  const runner = scriptedRunner(() => ok());
  const { runtime } = await contractRuntime(contract, runner);
  const opened: WebConfig[] = [];
  const phones: FakePhone[] = [];
  const screen: { nodes: readonly ScreenNode[] } = { nodes: EVERYTHING };
  const openBrowser = async (config: WebConfig): Promise<PhoneShop> => {
    opened.push(config);
    return {
      phone: () => {
        phones.push(new FakePhone(() => screen.nodes));
        return phones.at(-1) as FakePhone;
      },
      close: async () => {},
    };
  };
  const cli = (...argv: string[]) =>
    runCli(['run', ...argv, '--config', 'user-stories/c.mts'], { ...runtime, openBrowser });
  const messages = () => runtime.logger.lines.map(([, message]) => message);
  const report = () => {
    const bytes = runtime.fs.files.get(`${DIR}/reports/run-web.json`);
    return JSON.parse(toText(bytes as Uint8Array));
  };
  return { runtime, runner, opened, phones, screen, cli, messages, report };
};

const noBrowser = async () => {
  throw new Error('no browser');
};

describe('run --web', () => {
  it('plays the ready stories in the browser of the config, and reports them', async () => {
    const { runtime, runner, opened, phones, cli, messages, report } = await setUp();
    assert.equal(await cli('--web'), 0, messages().join('\n'));
    assert.equal(opened[0]?.url, 'http://localhost:8083');
    assert.equal(phones.length, 1);
    assert.ok(messages().includes('playing 1 flows in a browser'));
    assert.ok(messages().includes('1 green, 0 red; not run: 29 pending, 1 blocked'));
    assert.deepEqual(report().variants, [
      {
        id: READY,
        storyId: 'settings-044',
        scenario: 'A trial account has no Login methods group',
        status: 'green',
        reason: '',
        retried: false,
        infrastructure: false,
        artifacts: null,
        warnings: [],
      },
    ]);
    assert.deepEqual(report().notDrawn, []);
    assert.deepEqual(report().refused, ['https://outside.example']);
    assert.ok(messages().includes('the page was kept from: https://outside.example'));
    // The plans were for this run alone, and no device was asked for.
    assert.equal(runtime.fs.removedTempDirs.length, 1);
    assert.deepEqual(runner.calls, []);
  });

  it('fails on a red story, and keeps the run’s own artifacts alone', async () => {
    const { runtime, screen, cli, messages, report } = await setUp();
    const artifacts = `${DIR}/reports/run-web-artifacts`;
    runtime.fs.files.set(`${artifacts}/old--story/screen.png`, new Uint8Array());
    screen.nodes = [];
    assert.equal(await cli('--web'), 1);
    assert.equal(report().variants[0].status, 'red');
    assert.equal(report().variants[0].artifacts, `${artifacts}/${READY}`);
    assert.equal(messages().at(-1), `1 flows red (${DIR}/reports/run-web.json)`);
    assert.deepEqual(
      await runtime.fs.list(artifacts),
      ['console.log', 'screen.png', 'screen.txt'].map((file) => `${READY}/${file}`),
    );
    assert.equal(runtime.fs.removedTempDirs.length, 1);
  });

  it('keeps pictures of the screens when asked, and plays as many at once as told', async () => {
    const { runtime, cli } = await setUp();
    const shots = `${DIR}/reports/web-shots`;
    runtime.fs.files.set(`${shots}/old--story/01.png`, new Uint8Array());
    assert.equal(await cli('--web', '--shots', '--workers', '3'), 0);
    const kept = await runtime.fs.list(shots);
    assert.ok(kept.length > 0 && kept.every((file) => file.startsWith(`${READY}/`)), kept.join());
  });

  it('leaves out what a browser cannot show, by story or by variant, with the reason', async () => {
    for (const name of ['settings-044', READY]) {
      const { phones, cli, messages, report } = await setUp({
        web: { ...web, notDrawn: { [name]: 'the phone draws it' } },
      });
      assert.equal(await cli('--web'), 0);
      assert.equal(phones.length, 0);
      assert.ok(messages().includes(`not in a browser: ${READY}: the phone draws it`));
      assert.deepEqual(report().notDrawn, [{ id: READY, reason: 'the phone draws it' }]);
    }
  });

  it('leaves no report of an earlier run when the browser does not start', async () => {
    const { runtime } = await setUp();
    const file = `${DIR}/reports/run-web.json`;
    runtime.fs.files.set(file, new Uint8Array());
    const argv = ['run', '--web', '--config', 'user-stories/c.mts'];
    assert.equal(await runCli(argv, { ...runtime, openBrowser: noBrowser }), 1);
    assert.equal(runtime.fs.files.has(file), false);
  });

  it('warns of a name in notDrawn no story has, when it looks at every story', async () => {
    const warning = 'contract.web.notDrawn names no story: removed-044';
    const { cli, messages } = await setUp({
      web: { ...web, notDrawn: { 'removed-044': 'since removed', 'security-001': 'no sensor' } },
    });
    assert.equal(await cli('--web', '--id', 'settings-044'), 0);
    assert.ok(!messages().includes(warning));
    assert.equal(await cli('--web', '--area', 'settings'), 0);
    assert.ok(!messages().includes(warning));
    assert.equal(await cli('--web'), 0);
    assert.equal(messages().filter((message) => message.includes('names no story')).length, 1);
    assert.ok(messages().includes(warning));
  });

  it('refuses the options of a run on a device', async () => {
    const { phones, cli, messages } = await setUp();
    for (const option of [
      ['--runtime', '--dry-run'],
      ['--device', 'emulator-5554'],
      ['--coverage'],
    ]) {
      assert.notEqual(await cli('--web', ...option), 0);
      assert.match(
        String(messages().at(-1)),
        /--dry-run, --device and --coverage are not for run --web/,
      );
    }
    assert.equal(phones.length, 0);
  });

  it('needs the web section, and its options need it', async () => {
    const without = await setUp({});
    assert.equal(await without.cli('--web'), 1);
    assert.equal(without.messages().at(-1), 'run --web needs a contract.web section');
    const { cli, messages } = await setUp();
    assert.equal(await cli('--shots'), 2);
    assert.match(String(messages().at(-1)), /--shots is for run --web/);
    assert.equal(await cli('--workers', '2'), 2);
    assert.match(String(messages().at(-1)), /--workers is for run --web and run --jest/);
  });
});
