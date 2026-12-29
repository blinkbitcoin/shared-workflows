// biome-ignore-all lint/suspicious/noTemplateCurlyInString: a flow's own `${…}`, for Maestro's JavaScript
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { runMaestroFlow } from '../../../../src/adapters/web/maestro-flow.mts';
import { WebDriver } from '../../../../src/adapters/web/web-driver.mts';
import type { ScreenNode } from '../../../../src/domain/web-screen.mts';
import { memoryFileSystem } from '../../../support/fakes.mts';
import { FakePhone, nodeOf, textNode } from '../../../support/web-phone.mts';

type SetUp = {
  readonly screen?: readonly ScreenNode[];
  readonly output?: Readonly<Record<string, unknown>>;
  readonly files?: Record<string, string>;
};

const setUp = ({ screen = [], output = {}, files = {} }: SetUp = {}) => {
  const phone = new FakePhone(screen);
  /** Runs the commands, and answers what the phone and the fixtures were asked to do. */
  const running = async (commands: string): Promise<string[]> => {
    phone.done.length = 0;
    const fs = memoryFileSystem({ 'flows/main.yaml': `appId: x\n---\n${commands}`, ...files });
    await runMaestroFlow('flows/main.yaml', {
      driver: new WebDriver(phone),
      fs,
      output,
      ask: async (name, params) => {
        phone.done.push(`ask ${name} ${JSON.stringify(params)}`);
      },
    });
    return [...phone.done];
  };
  return { phone, running };
};

/** Goes back when the condition holds. */
const backWhen = (condition: string) => `- runFlow: { when: { ${condition} }, commands: [back] }`;

/** Hides the keyboard when the condition holds of it. */
const hide = (name: string) =>
  `- runFlow: { when: { ${name}: { id: ".*inputmethod.*" } }, commands: [hideKeyboard] }`;

/** Runs a flow whose header says more than its app. */
const top = (more: string) =>
  setUp({ files: { 'flows/main.yaml': `appId: x\n${more}\n---\n- back\n` } }).running('');

const at = (y: number) => ({ box: { x: 0, y, width: 100, height: 20 } });

describe('runMaestroFlow', () => {
  it('fails on a file that is not there, or that holds no commands', async () => {
    const context = {
      driver: new WebDriver(new FakePhone()),
      fs: memoryFileSystem({ 'empty.yaml': 'appId: x\n' }),
      output: {},
      ask: async () => {},
    };
    await assert.rejects(runMaestroFlow('none.yaml', context), /there is no flow none.yaml/);
    await assert.rejects(runMaestroFlow('empty.yaml', context), /empty.yaml is no Maestro flow/);
  });

  it('fails on a file Maestro does not read', async () => {
    for (const [file, message] of [
      ['- back\n', 'is no Maestro flow: it needs appId, then --- and a list of commands'],
      ['name: x\n---\n- back\n', 'is no Maestro flow: it needs appId'],
      ['appId: x\n---\n- back\n---\n- back\n', 'is no Maestro flow: it needs appId'],
      ['appId: x\n---\n- runFlow:\n\twhen:\n\t\tvisible: Home\n', 'is no YAML: '],
      ['appId: x\n---\n- back: 1\n  assertVisible: Never\n', 'one command at a time: back, ass'],
      ['appId: x\n---\n- assertVisible:\n', 'the Maestro command "assertVisible" says nothing'],
      ['appId: x\n---\n- runFlow: { when: { platform: Android } }\n', 'runFlow needs a file or'],
      ['appId: x\n---\n- runFlow: { file: a.yaml, commands: [] }\n', 'runFlow needs a file or'],
    ] as const) {
      const { running } = setUp({ files: { 'flows/main.yaml': file } });
      await assert.rejects(running(''), (error: Error & { code?: string }) => {
        assert.ok(error.message.includes(message), error.message);
        assert.equal(error.code, 'config');
        return true;
      });
    }
  });

  it('names what a flow file asks for at its top, but for what does nothing', async () => {
    for (const field of ['onFlowStart', 'onFlowComplete'])
      await assert.rejects(top(`${field}: [{ assertVisible: Never }]`), {
        code: 'unsupported',
        message: `no Maestro flow field "${field}" in a browser yet`,
      });
    await assert.rejects(top('env: { A: b }'), /no Maestro flow field "env"/);
    assert.deepEqual(await top('name: Log in\ntags: [util]\njsEngine: graaljs'), ['back']);
  });

  it('names what it does not know', async () => {
    const { running } = setUp();
    for (const [commands, unknown] of [
      ['- dance', 'no Maestro command "dance"'],
      ['- {}', 'no Maestro command ""'],
      ['- pressKey: Volume', 'no Maestro key "Volume"'],
      ['- tapOn: { point: "1%,1%" }', 'no Maestro selector {"point":"1%,1%"}'],
      ['- runFlow: { when: { moon: full }, commands: [] }', 'no Maestro condition "moon"'],
      ['- runScript: { file: other.js }', 'no Maestro script other.js'],
      ['- assertVisible: { text: Save, enabled: false }', 'no Maestro selector field "enabled"'],
      [
        '- assertVisible: { text: Save, id: save }',
        'no Maestro selector {"text":"Save","id":"save"}',
      ],
      ['- tapOn: { id: "row-.*" }', 'no Maestro id pattern "row-.*"'],
      ['- assertNotVisible: { text: Save, below: Top }', 'no Maestro selector field "below"'],
      ['- scrollUntilVisible: { element: { text: a, index: 1 } }', 'selector field "index"'],
      ['- tapOn: { text: Save, retryTapIfNoChange: true }', 'selector field "retryTapIfNoChange"'],
      [
        '- extendedWaitUntil: { notVisible: Save }',
        'no Maestro extendedWaitUntil field "notVisible"',
      ],
      ['- swipe: { from: { id: row }, direction: UP }', 'no Maestro swipe field "from"'],
      ['- launchApp: { permissions: {} }', 'no Maestro launchApp field "permissions"'],
      ['- runFlow: { commands: [], env: {} }', 'no Maestro runFlow field "env"'],
      ['- inputText: { text: hi }', 'no Maestro inputText field "text"'],
      [
        '- scrollUntilVisible: { element: a, visibilityPercentage: 9 }',
        'scrollUntilVisible field "vis',
      ],
      ['- runScript: { file: run-fixture.js }', 'no Maestro script run-fixture.js'],
      ['- swipe: { start: "50, 800", end: "50, 200" }', 'no Maestro point "50, 800"'],
      ['- swipe: { start: "50%, 80%" }', 'no Maestro point "undefined"'],
      ['- swipe: { start: "50%, 80%", end: "50%, 120%" }', 'no Maestro point "50%, 120%"'],
      ['- swipe: { direction: SIDEWAYS }', 'no Maestro swipe direction "SIDEWAYS"'],
      ['- scrollUntilVisible: { element: a, direction: LEFT }', 'direction "LEFT"'],
      ['- eraseText: { characters: 3 }', 'no Maestro eraseText field "characters"'],
      ['- eraseText: some', 'no Maestro eraseText "some"'],
      ['- extendedWaitUntil: { visible: a, timeout: long }', 'extendedWaitUntil timeout "long"'],
    ] as const)
      await assert.rejects(running(commands), (error: Error & { code?: string }) => {
        assert.equal(error.code, 'unsupported');
        assert.ok(error.message.includes(unknown), error.message);
        return true;
      });
  });

  it('looks for an element under another, and fails when it is not there', async () => {
    const { running } = setUp({ screen: [textNode('Top', at(100)), textNode('Save', at(200))] });
    await running('- assertVisible: { text: Save, below: Top }');
    await assert.rejects(running('- assertVisible: { text: Top, below: Save }'), {
      code: 'red',
      message: /"Top" is not below "Save"/,
    });
  });

  it('takes a condition for false only when the screen says so', async () => {
    const { phone, running } = setUp({ screen: [textNode('Home')] });
    for (const name of ['visible', 'notVisible'])
      await assert.rejects(running(backWhen(`${name}: "("`)), SyntaxError);
    phone.broken = true;
    await assert.rejects(running(backWhen('visible: Save')), /has been closed/);
  });

  it('taps by pattern, by id and under another element', async () => {
    const { running } = setUp({
      screen: [
        textNode('Settings', at(100)),
        nodeOf({ id: 'version', ...at(200) }),
        textNode('Settings', at(300)),
      ],
    });
    assert.deepEqual(await running('- tapOn: "Sett.*"'), ['touch 50,110']);
    assert.deepEqual(await running('- tapOn: { id: Version }'), ['touch 50,210']);
    assert.deepEqual(await running('- tapOn: { text: Settings, below: { id: version } }'), [
      'touch 50,310',
    ]);
  });

  it('taps more than once, at a point of the element, or only what is there', async () => {
    const { phone, running } = setUp({ screen: [textNode('Row', at(100))] });
    assert.deepEqual(await running('- tapOn: { text: Row, repeat: 3, delay: 200 }'), [
      'touch 50,110',
      'touch 50,110',
      'touch 50,110',
    ]);
    assert.ok(phone.now >= 400);
    assert.deepEqual(await running('- tapOn: { text: Row, point: "90%,50%" }'), ['touch 90,110']);
    assert.deepEqual(await running('- tapOn: { text: Row, optional: true }'), ['touch 50,110']);
    assert.deepEqual(await running('- tapOn: { text: Gone, optional: true }'), []);
    await assert.rejects(running('- tapOn: { text: Row, point: "10,10" }'), {
      code: 'unsupported',
      message: 'no Maestro point "10,10" in a browser yet',
    });
  });

  it('works out what stands in ${} with the fixtures’ answers', async () => {
    const { running } = setUp({ output: { account: { phone: '7000', level: 2 } } });
    assert.deepEqual(
      await running(
        [
          '- inputText: ${output.account.phone}',
          '- inputText: "+503 ${output.account.phone}/${output.account.level + 1}"',
          '- openLink: app://${output.account.phone}',
          '- inputText: 12',
        ].join('\n'),
      ),
      ['type 7000', 'type +503 7000/3', 'openLink "app://7000"', 'type 12'],
    );
  });

  it('runs commands only when all the conditions hold', async () => {
    const { running } = setUp({
      screen: [textNode('Home', at(100)), textNode('Edit', at(200))],
      output: { account: { kind: 'custodial' } },
    });
    const held = async (when: string) =>
      (await running(`- runFlow: { when: ${when}, commands: [hideKeyboard] }`)).length > 0;
    assert.equal(await held('{ true: "${output.account.kind == \'custodial\'}" }'), true);
    assert.equal(await held('{ true: "${output.account.kind == \'other\'}" }'), false);
    for (const [value, holds] of [
      ['7000', true],
      ['0', false],
      ['0.0', false],
      ['', false],
      ['False', false],
      ['${output.account.none}', false],
      ['${null}', false],
    ] as const)
      assert.equal(await held(`{ true: "${value}" }`), holds, value);
    assert.equal(await held('{ platform: Android }'), true);
    assert.equal(await held('{ platform: iOS }'), false);
    assert.equal(await held('{ visible: Home, notVisible: Login }'), true);
    assert.equal(await held('{ visible: Home, notVisible: Edit }'), false);
    assert.equal(await held('{ visible: { text: Edit, below: Home } }'), true);
    assert.equal(await held('{ visible: { text: Home, below: Edit } }'), false);
    assert.equal(await held('{ notVisible: { text: Home, below: Edit } }'), true);
    assert.equal(await held('{ notVisible: { text: Edit, below: Home } }'), false);
  });

  it('gives a condition and an optional tap Maestro’s 7 seconds from the last thing done', async () => {
    const { phone, running } = setUp();
    const later = (ms: number, before = 'Splash') => {
      const from = phone.now;
      phone.draw = ({ now }) => [textNode(now - from < ms ? before : 'Log in')];
    };
    const when = '- runFlow: { when: { visible: Log in }, commands: [back] }';
    const optional = '- tapOn: { text: Log in, optional: true }';
    later(6500);
    assert.deepEqual(await running(when), ['back']);
    later(6500);
    assert.deepEqual(await running(optional), ['touch 50,410']);
    // Only what acts on the app starts the 7 seconds over: a check, or what was passed over, does not.
    later(7500);
    assert.deepEqual(await running(`${when}\n${optional}\n- assertVisible: Splash\n${when}`), []);
    later(7500);
    assert.deepEqual(await running(`${when}\n- hideKeyboard\n${when}`), ['hide keyboard', 'back']);
    later(6500, 'Loading');
    assert.deepEqual(await running(backWhen('notVisible: Loading')), ['back']);
    later(20_000, 'Loading');
    assert.deepEqual(await running(backWhen('notVisible: Loading')), []);
  });

  it('decides nothing on an empty screen, but for a stopped app’s', async () => {
    const { phone, running } = setUp();
    for (const condition of ['visible: Log in', 'notVisible: Log in'])
      await assert.rejects(running(`- launchApp\n${backWhen(condition)}`), {
        code: 'red',
        message: /nothing is on screen, so "Log in" cannot be told absent/,
      });
    assert.deepEqual(await running(`- stopApp\n${backWhen('visible: Log in')}`), ['stop']);
    // The 7 seconds after a launch are counted from what the app first draws.
    const from = phone.now;
    phone.draw = ({ now }) => {
      if (now - from < 20_000) return [];
      return [textNode(now - from < 26_000 ? 'Splash' : 'Log in')];
    };
    assert.deepEqual(await running(`- launchApp\n${backWhen('visible: Log in')}`), [
      'open',
      'back',
    ]);
  });

  it('starts a stopped app with a link, and gives a running one the link', async () => {
    const { running } = setUp({ output: { account: { token: 't1' } } });
    const link = '- openLink: ${"app://login?token=" + output.account.token}';
    assert.deepEqual(await running(['- stopApp', link, link].join('\n')), [
      'stop',
      'open with app://login?token=t1',
      'openLink "app://login?token=t1"',
    ]);
    // Launched the usual way after the stop, it runs again: the next link is one to a running app.
    assert.deepEqual(await running(['- stopApp', '- launchApp', link].join('\n')), [
      'stop',
      'open',
      'openLink "app://login?token=t1"',
    ]);
  });

  it('knows the keyboard by the id Android gives it, open while a field takes text', async () => {
    const { phone, running } = setUp({ screen: [textNode('Home')] });
    assert.deepEqual(await running(hide('visible')), []);
    assert.deepEqual(await running(hide('notVisible')), ['hide keyboard']);
    phone.typing = true;
    assert.deepEqual(await running(hide('visible')), ['hide keyboard']);
    assert.deepEqual(await running(hide('notVisible')), []);
    // It may open a moment after the tap that asks for it.
    const from = phone.now;
    phone.keyboardOpen = async () => phone.now - from >= 3000;
    assert.deepEqual(await running(hide('visible')), ['hide keyboard']);
  });

  it('runs the flow of another file, beside the one that names it', async () => {
    const { running } = setUp({
      files: {
        [`${process.cwd()}/flows/parts/login.yaml`]:
          'appId: x\n---\n- runFlow: code.yaml\n- back\n',
        [`${process.cwd()}/flows/parts/code.yaml`]: 'appId: x\n---\n- inputText: "000000"\n',
      },
    });
    assert.deepEqual(await running('- runFlow: { file: parts/login.yaml }'), [
      'type 000000',
      'back',
    ]);
  });

  it('asks the fixture service for what the fixture script asks', async () => {
    const { running } = setUp({ output: { account: { name: 'sam' } } });
    assert.deepEqual(
      await running(
        [
          '- runScript:',
          '    file: ../node_modules/story-contract/maestro/run-fixture.js',
          '    env:',
          '      FIXTURE: user',
          '      FIXTURE_PARAMS: \'{"username":"${output.account.name}"}\'',
          '- runScript: { file: run-fixture.js, env: { FIXTURE: card } }',
        ].join('\n'),
      ),
      ['ask user {"username":"sam"}', 'ask card {}'],
    );
  });

  it('does the rest of what a flow does', async () => {
    const { phone, running } = setUp({ screen: [textNode('Home', at(400))] });
    assert.deepEqual(
      await running(
        [
          '- launchApp: { clearState: true }',
          '- launchApp',
          '- launchApp: { stopApp: false }',
          '- extendedWaitUntil: { visible: Home, timeout: 100 }',
          '- assertVisible: Home',
          '- assertNotVisible: Login',
          '- scrollUntilVisible: { element: Home }',
          '- scrollUntilVisible: { element: Home, direction: UP }',
          '- waitForAnimationToEnd',
          '- eraseText',
          '- eraseText: 3',
          '- eraseText: { charactersToErase: 4 }',
          '- pressKey: Enter',
          '- pressKey: back',
          '- pressKey: Home',
          '- setLocation: { latitude: 1 }',
          '- swipe: { direction: LEFT }',
          '- swipe: { start: "50%, 80%", end: "50%, 20%" }',
        ].join('\n'),
      ),
      [
        'open cleared',
        'open',
        'foreground',
        'erase',
        'erase 3',
        'erase 4',
        'enter',
        'back',
        'background',
        'setLocation {"latitude":1}',
        'drag 90,500 to 10,500',
        'drag 50,800 to 50,200',
      ],
    );
    const before = phone.now;
    await assert.rejects(running('- extendedWaitUntil: { visible: Never, timeout: 100 }'));
    assert.equal(phone.now - before, 100);
    await running('- extendedWaitUntil: { visible: Home }');
  });
});
