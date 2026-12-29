/** Every command a setup flow may hold, and every one it may not. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Driver } from '../../../src/jest/driver/driver';
import { runFlowFile } from '../../../src/jest/driver/maestro-flow';
import { NotAsAsked } from '../../../src/jest/driver/not-as-asked';

let folder: string;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'maestro-flow-'));
});
afterEach(() => rmSync(folder, { recursive: true }));

/** A driver that writes down what it is asked, with the texts it is told are on screen. */
const recorder = (visible: string[] = [], platform = 'android') => {
  const asked: unknown[][] = [];
  const own: Record<string, unknown> = {
    platform,
    outputs: { account: { token: 't1', name: 'maria', on: true, texts: 'yes' } },
    isVisible: async (target: { pattern?: string; idPattern?: string }) =>
      visible.includes(target.pattern ?? `#${target.idPattern}`),
  };
  const app = new Proxy(own, {
    get: (known, name: string) =>
      name in known
        ? known[name]
        : async (...given: unknown[]) => {
            asked.push([name, ...given]);
          },
  }) as unknown as Driver;
  return { app, asked };
};

/** What a flow with these commands asks of the driver. */
const played = async (commands: string, on = recorder()): Promise<unknown[][]> => {
  const file = join(folder, 'flow.yaml');
  writeFileSync(file, `appId: app.example\n---\n${commands}\n`);
  await runFlowFile(on.app, file);
  return on.asked;
};

describe('a command', () => {
  it.each([
    ['- tapOn: Next.*', [['tap', { pattern: 'Next.*' }]]],
    ['- tapOn: {id: next}', [['tap', { idPattern: 'next' }]]],
    ['- tapOn: 5', [['tap', { pattern: '5' }]]],
    ['- tapOn: {text: 5, label: Pick five}', [['tap', { pattern: '5' }]]],
    ['- tapOn: {id: amount, point: "95%,50%"}', [['tapField', { idPattern: 'amount' }]]],
    ['- tapOn: {text: Next}', [['tap', { pattern: 'Next' }]]],
    [
      '- tapOn: {id: logo, repeat: 3, delay: 40}',
      [
        ['tap', { idPattern: 'logo' }],
        ['delay', 40],
        ['tap', { idPattern: 'logo' }],
        ['delay', 40],
        ['tap', { idPattern: 'logo' }],
      ],
    ],
    [
      '- tapOn: {id: logo, repeat: 2}',
      [
        ['tap', { idPattern: 'logo' }],
        ['delay', 0],
        ['tap', { idPattern: 'logo' }],
      ],
    ],
    [
      '- extendedWaitUntil: {visible: Home, timeout: 900}',
      [['expectVisible', { pattern: 'Home' }, 900]],
    ],
    [
      '- extendedWaitUntil: {notVisible: {id: load}, timeout: 90}',
      [['expectNotVisible', { idPattern: 'load' }, 90]],
    ],
    // With no time of its own it waits as long as the driver does, and not for ever.
    ['- extendedWaitUntil: {visible: Home}', [['expectVisible', { pattern: 'Home' }, undefined]]],
    ['- assertVisible: Home', [['expectVisible', { pattern: 'Home' }]]],
    ['- assertNotVisible: Home', [['expectNotVisible', { pattern: 'Home' }]]],
    ['- scrollUntilVisible: {element: Save}', [['scroll', { pattern: 'Save' }, 'down', undefined]]],
    [
      '- scrollUntilVisible: {element: {id: top}, direction: UP}',
      [['scroll', { idPattern: 'top' }, 'up', undefined]],
    ],
    [
      '- scrollUntilVisible: {element: Save, timeout: 900, speed: 40, centerElement: true}',
      [['scroll', { pattern: 'Save' }, 'down', 900]],
    ],
    ['- inputText: 12', [['typeFocused', '12']]],
    ['- inputText: {text: hello, label: Greet}', [['typeFocused', 'hello']]],
    ['- eraseText', [['erase']]],
    ['- eraseText: 50', [['erase']]],
    ['- eraseText: {charactersToErase: 50}', [['erase']]],
    ['- pressKey: Enter', [['submit']]],
    ['- pressKey: back', [['back']]],
    ['- pressKey: {key: back}', [['back']]],
    ['- pressKey: Home', [['background']]],
    ['- launchApp', [['launch', { clearState: false, stopApp: undefined }]]],
    ['- launchApp: app.example', [['launch', { clearState: false, stopApp: undefined }]]],
    [
      '- launchApp: {clearState: true, stopApp: false}',
      [['launch', { clearState: true, stopApp: false }]],
    ],
    ['- stopApp', [['stop']]],
    ['- openLink: shop://x', [['openLink', 'shop://x']]],
    ['- openLink: {link: shop://x}', [['openLink', 'shop://x']]],
    ['- back', [['back']]],
    ['- back: {label: Leave}', [['back']]],
    ['- hideKeyboard', [['hideKeyboard']]],
    ['- waitForAnimationToEnd', [['settleScreen']]],
    ['- waitForAnimationToEnd: {timeout: 3000}', [['settleScreen']]],
    ['- setLocation: {latitude: 13.5, longitude: -89}', [['setLocation', 13.5, -89]]],
    [
      '- runScript: {file: a/run-fixture.js, env: {FIXTURE: account}}',
      [['fixture', 'account', {}]],
    ],
    [
      `- runScript: {file: run-fixture.js, env: {FIXTURE: people, FIXTURE_PARAMS: '{"name":"\${output.account.name}"}'}}`,
      [['fixture', 'people', { name: 'maria' }]],
    ],
  ])('%s', async (command, asks) => {
    expect(await played(command)).toEqual(asks);
  });

  it.each([
    ['- doubleTapOn: Next', 'the Maestro command "doubleTapOn" is not simulated'],
    ['- pressKey: Volume Up', 'the Maestro key "Volume Up" is not simulated'],
    ['- tapOn: {point: "50%,50%"}', 'the Maestro selector {"point":"50%,50%"} is not simulated'],
    [
      '- tapOn: {id: next, text: Next}',
      'the Maestro selector {"id":"next","text":"Next"} is not simulated',
    ],
    ['- tapOn: {text: Next, index: 1}', 'the Maestro field "index" of tapOn is not simulated'],
    [
      '- assertVisible: {text: Next, enabled: true}',
      'the Maestro field "enabled" of assertVisible is not simulated',
    ],
    [
      '- assertNotVisible: {text: Next, below: Title}',
      'the Maestro field "below" of assertNotVisible is not simulated',
    ],
    [
      '- extendedWaitUntil: {visible: {text: Next, checked: true}, timeout: 9}',
      'the Maestro field "checked" of extendedWaitUntil is not simulated',
    ],
    [
      '- scrollUntilVisible: {element: {text: Next, optional: true}}',
      'the Maestro field "optional" of scrollUntilVisible is not simulated',
    ],
    [
      '- runFlow: {when: {visible: {text: Next, selected: true}}, commands: [back]}',
      'the Maestro field "selected" of when is not simulated',
    ],
    ['- inputText: {value: hello}', 'the Maestro field "value" of inputText is not simulated'],
    [
      '- openLink: {link: shop://x, browser: true}',
      'the Maestro field "browser" of openLink is not simulated',
    ],
    [
      '- launchApp: {permissions: {all: deny}}',
      'the Maestro field "permissions" of launchApp is not simulated',
    ],
    [
      '- runFlow: {file: a.yaml, env: {NAME: x}}',
      'the Maestro field "env" of runFlow is not simulated',
    ],
    ['- runScript: {file: other.js}', 'the Maestro script other.js is not simulated'],
    ['- runScript: {file: run-fixture.js}', 'the Maestro script run-fixture.js is not simulated'],
    [
      '- runFlow: {when: {enabled: Next}, commands: [back]}',
      'the Maestro condition "enabled" is not simulated',
    ],
  ])('%s fails by name', async (command, message) => {
    await expect(played(command)).rejects.toThrow(message);
  });
});

describe('a ${…}', () => {
  it.each([
    ['whole', '${output.account.token}', 't1'],
    [
      'within a text',
      'login?token=${output.account.token}&as=${output.account.name}',
      'login?token=t1&as=maria',
    ],
    ['two and nothing else', '${output.account.token}${output.account.name}', 't1maria'],
    ['absent', 'plain', 'plain'],
  ])('%s is worked out with the fixtures’ answers', async (_what, text, typed) => {
    expect(await played(`- inputText: '${text}'`)).toEqual([['typeFocused', typed]]);
  });

  it('stands in a selector too', async () => {
    expect(
      await played(
        "- tapOn: '${output.account.name}'\n- tapOn: {id: 'user-${output.account.name}'}",
      ),
    ).toEqual([
      ['tap', { pattern: 'maria' }],
      ['tap', { idPattern: 'user-maria' }],
    ]);
  });
});

describe('commands under a condition', () => {
  it.each([
    ["true: '${output.account.on}'", true],
    ["true: '${String(output.account.on)}'", true],
    // As Maestro decides it (Orchestra.kt, evaluateCondition): any text but these is true.
    ["true: '${output.account.texts}'", true],
    ["true: '${output.account.token}'", true],
    ["true: 'False'", false],
    ["true: ' '", false],
    ["true: '${output.account.missing}'", false],
    ["true: '${null}'", false],
    ["true: '${0.0}'", false],
    ['true: 0', false],
    ['true: 7', true],
    ['true: true', true],
    ["true: '${!output.account.on}'", false],
    ['platform: Android', true],
    ['platform: iOS', false],
    ['visible: Home', true],
    ['visible: Other', false],
    ['visible: {id: menu}', true],
    ['notVisible: Home', false],
    ['notVisible: Other', true],
    // The emulator's keyboard window, which there is none of here.
    ['visible: {id: .*inputmethod.*}', false],
    ['platform: Android, visible: Other', false],
    ['platform: Android, visible: Home', true],
  ])('{%s}: run %s', async (when, runs) => {
    const on = recorder(['Home', '#menu', '#.*inputmethod.*']);
    expect(await played(`- runFlow: {when: {${when}}, commands: [back]}`, on)).toEqual(
      runs ? [['back']] : [],
    );
  });

  it('run without one, and a condition alone runs nothing', async () => {
    expect(await played('- runFlow: {commands: [back]}')).toEqual([['back']]);
    expect(await played('- runFlow: {when: {platform: Android}}')).toEqual([]);
  });
});

describe('a command that is optional', () => {
  /** A driver on which nothing named is on the screen, or on which the app itself fails. */
  const failing = (error: Error) => {
    const asked: unknown[][] = [];
    const fails =
      (name: string) =>
      async (...given: unknown[]) => {
        asked.push([name, ...given]);
        throw error;
      };
    const own = Object.fromEntries(
      ['tap', 'tapField', 'expectVisible', 'expectNotVisible', 'scroll'].map((name) => [
        name,
        fails(name),
      ]),
    );
    const back = async () => void asked.push(['back']);
    return { app: { platform: 'android', outputs: {}, ...own, back } as unknown as Driver, asked };
  };
  const missing = new NotAsAsked('not on screen: "Later"');

  it.each([
    // An optional tap looks for 7 seconds, not 17.
    ['tapOn: {text: Later, optional: true}', ['tap', { pattern: 'Later' }, 7000]],
    [
      'tapOn: {id: later, point: "5%,50%", optional: true}',
      ['tapField', { idPattern: 'later' }, 7000],
    ],
    ['assertVisible: {text: Later, optional: true}', ['expectVisible', { pattern: 'Later' }]],
    ['assertNotVisible: {text: Later, optional: true}', ['expectNotVisible', { pattern: 'Later' }]],
    [
      'extendedWaitUntil: {visible: Later, timeout: 9, optional: true}',
      ['expectVisible', { pattern: 'Later' }, 9],
    ],
    [
      'scrollUntilVisible: {element: Later, optional: true}',
      ['scroll', { pattern: 'Later' }, 'down', undefined],
    ],
  ])('goes on without it: %s', async (command, asks) => {
    const on = failing(missing);
    expect(await played(`- ${command}\n- back`, on)).toEqual([asks, ['back']]);
    const not = failing(missing);
    const needed = played(`- ${command.replace('true}', 'false}')}\n- back`, not);
    await expect(needed).rejects.toThrow(missing);
  });

  it('still fails when it is the app that fails', async () => {
    const broken = failing(new Error('no such module'));
    await expect(played('- tapOn: {text: Later, optional: true}', broken)).rejects.toThrow(
      'no such module',
    );
  });
});

describe('a flow file', () => {
  it('runs another, found from where the first lies', async () => {
    mkdirSync(join(folder, 'inner'));
    writeFileSync(join(folder, 'inner', 'one.yaml'), 'appId: x\n---\n- runFlow: ../two.yaml\n');
    writeFileSync(join(folder, 'two.yaml'), 'appId: x\n---\n- back\n');
    expect(await played('- runFlow: inner/one.yaml')).toEqual([['back']]);
    expect(await played('- runFlow: {file: inner/one.yaml}')).toEqual([['back']]);
  });

  it('without commands fails by name', async () => {
    const file = join(folder, 'empty.yaml');
    writeFileSync(file, 'appId: x\n');
    await expect(runFlowFile(recorder().app, file)).rejects.toThrow(
      `${file} holds no Maestro commands`,
    );
  });
});
