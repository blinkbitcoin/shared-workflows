/** Starting and stopping the app, links, the Home and Back keys, fixtures: the phone around it. */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Driver } from '../../../src/jest/driver/driver';
import { phone } from '../../../src/jest/phone/phone';
import { host } from '../../../src/jest/phone/system';
import { driverFor, freshPhone, onScreen, type Screen } from './test-app';

beforeEach(freshPhone);

const onAndroid = () => phone().platform === 'android';
/** What an app hears as it goes to the background. */
const leaving = () => (onAndroid() ? 'background' : 'inactive, background');

/** A screen that keeps a count in memory and says how it was started and what it was told. */
const Diary: Screen = ({ React, native: { AppState, BackHandler, Linking, Text } }) => {
  const [count, setCount] = React.useState(0);
  const [told, setTold] = React.useState<string[]>([]);
  React.useEffect(() => {
    const say = (what: string) => setTold((before) => [...before, what]);
    Linking.getInitialURL().then((url) => say(`started with ${url}`));
    const listeners = [
      Linking.addEventListener('url', ({ url }) => say(`link ${url}`)),
      AppState.addEventListener('change', (state) => say(state)),
      BackHandler.addEventListener('hardwareBackPress', () => {
        say('back');
        return true;
      }),
    ];
    return () => {
      for (const listener of listeners) listener.remove();
    };
  }, [AppState, BackHandler, Linking]);
  return (
    <>
      <Text onPress={() => setCount(count + 1)}>{`Count ${count}`}</Text>
      <Text>{told.join(', ')}</Text>
    </>
  );
};

describe('a start of the app', () => {
  it('happens when something is asked of it, and not before', async () => {
    let starts = 0;
    const app = driverFor(({ native: { Text } }) => {
      starts += 1;
      return <Text>Up</Text>;
    });
    await app.settleScreen();
    await app.launch({ clearState: false });
    expect(starts).toBe(0);
    expect(app.screenText()).toBe('(the app is not running)');
    await app.settleScreen();
    expect(app.screenText()).toBe('on screen: Up');
    await app.launch({ clearState: false });
    expect(await app.isVisible({ text: 'Up' })).toBe(true);
    expect(starts).toBe(2);
    await app.stop();
    expect(app.screenText()).toBe('(the app is not running)');
  });

  it.each([
    ['time passes', (app: Driver) => app.wait(1)],
    ['the story ends', (app: Driver) => app.end()],
  ])('happens when %s too, and fails there when the app cannot start', async (_what, does) => {
    const app = driverFor(Diary, {
      load: () => {
        throw new Error('no such module');
      },
    });
    await app.launch({ clearState: false });
    await expect(does(app)).rejects.toThrow('no such module');
  });

  it('is not one more at the end of a story that started the app', async () => {
    let starts = 0;
    const app = driverFor(({ native: { Text } }) => {
      starts += 1;
      return <Text>Up</Text>;
    });
    await app.end();
    expect(starts).toBe(0);
    await app.launch({ clearState: false });
    await app.end();
    await app.end();
    expect(starts).toBe(1);
    await app.stop();
  });

  it('is anew: what the app held in memory is gone, what it stored is not', () =>
    onScreen(Diary, async (app) => {
      await app.tap({ text: 'Count 0' });
      await app.expectVisible({ text: 'Count 1' });
      phone().storage.set('kept', 'yes');
      await app.launch({ clearState: false, stopApp: true });
      await app.expectVisible({ text: 'Count 0' });
      expect(phone().storage.get('kept')).toBe('yes');
    }));

  it('only brings a running app back to the front when told not to stop it', () =>
    onScreen(Diary, async (app) => {
      await app.tap({ text: 'Count 0' });
      await app.background();
      expect(phone().running.appState).toBe('background');
      await app.launch({ clearState: false, stopApp: false });
      await app.expectVisible({ text: 'Count 1' });
      await app.expectVisible({
        text: `started with null, ${leaving()}, active`,
      });
    }));

  it('after a clean install keeps what is not the app’s, and an iPhone its keychain', () =>
    onScreen(
      Diary,
      async (app) => {
        const before = phone();
        const { platform } = before;
        before.storage.set('kept', 'no');
        before.keychain.set('server', { username: 'a', password: 'b' });
        before.passwordManager.present = true;
        before.attested = true;
        const hardware = {
          biometrics: { sensor: 'face', enrolled: true, atPrompts: ['leave'] },
          camera: { sees: () => 'a code' },
          photo: { codes: ['a code'] },
          nfc: { present: true, card: { texts: ['a text'] } },
        } as const;
        Object.assign(before, hardware);
        before.faults = { names: ['slow'], rules: [] };
        before.databases.set('kept', new Map([['kept', 'no']]));
        before.otherApps.add('chat');
        before.ownSchemes.add('shop');
        const heard = {
          refused: ['tracker.example'],
          failed: ['500 127.0.0.1/graphql'],
          uncaught: ['Error: forgotten'],
          reported: ['Error: broken'],
        };
        Object.assign(before, heard);
        await app.launch({ clearState: true });
        const after = phone();
        // What went wrong before it is the story's still.
        expect(after).toMatchObject(heard);
        expect(after.databases.size).toBe(0);
        expect([...after.otherApps]).toEqual(['chat', 'mail']);
        expect([...after.ownSchemes]).toEqual(['shop', 'store']);
        expect(after).not.toBe(before);
        expect(after.storage.size).toBe(0);
        expect(after.keychain.size).toBe(platform === 'ios' ? 1 : 0);
        expect(after.passwordManager.present).toBe(true);
        expect(after.faults.names).toEqual(['slow']);
        expect(after).toMatchObject({ platform, build: 'debug', attested: true });
        expect(after).toMatchObject(hardware);
        // And the network is as the app under test says.
        expect([...after.unreachable]).toEqual(['far.example']);
        expect(after.reachable).toEqual(['near.example']);
        expect(after.absent).toEqual(['field']);
        expect(after.standIns).toEqual({ 'https://a': 'http://b' });
        expect(Object.keys(after.servers)).toEqual(['https://c']);
        expect(after.remoteConfig.console).toEqual({ key: 'value' });
        expect(after.throughProxy).toBe(true);
      },
      {
        unreachable: ['far.example'],
        reachable: ['near.example'],
        absentOnBackend: ['field'],
        standIns: { 'https://a': 'http://b' },
        servers: { 'https://c': () => null },
        remoteConfig: { key: 'value' },
        throughProxy: true,
        otherApps: ['mail'],
        ownSchemes: ['store'],
      },
    ));

  it('after a clean install finds nothing left running of the app before it', async () => {
    const beats: number[] = [];
    let starts = 0;
    await onScreen(
      ({ React, native: { Text } }) => {
        React.useEffect(() => {
          starts += 1;
          const mine = starts;
          setInterval(() => beats.push(mine), 5);
        }, []);
        return <Text>Up</Text>;
      },
      async (app) => {
        await app.expectVisible({ text: 'Up' });
        await app.launch({ clearState: true, stopApp: false });
        await app.expectVisible({ text: 'Up' });
        expect(starts).toBe(2);
        beats.length = 0;
        await app.wait(50);
        expect(new Set(beats)).toEqual(new Set([2]));
      },
    );
  });

  // A phone ends the process: React takes nothing down first, so nobody saves on the way out.
  it('ends by being killed: what the app would do as its screens go is not done', async () => {
    const goodbye = jest.fn();
    await onScreen(
      ({ React, native: { Linking, Text } }) => {
        const storage = jest.requireMock('@react-native-async-storage/async-storage').default;
        React.useEffect(
          () => () => {
            goodbye();
            void storage.setItem('goodbye', 'saved');
            void Linking.openURL('https://example.com/goodbye');
            void fetch('https://tracker.example/goodbye').catch(goodbye);
            new WebSocket('wss://tracker.example/goodbye').addEventListener('error', goodbye);
          },
          [storage, Linking],
        );
        return <Text>Up</Text>;
      },
      (app) => app.expectVisible({ text: 'Up' }),
    );
    await new Promise((resolve) => host().setTimeout(resolve, 50));
    expect(goodbye).toHaveBeenCalledTimes(1);
    expect(phone().storage.size).toBe(0);
    expect(phone().opened).toEqual([]);
    expect(phone().refused).toEqual([]);
    expect(phone().running.ended).toBe(false);
  });

  it('goes through no story proxy unless the app under test says so', async () => {
    const app = driverFor(Diary);
    await app.launch({ clearState: true });
    expect(phone().throughProxy).toBe(false);
  });

  it.each(['debug', 'release'] as const)('has the developer flag of a %s build', async (build) => {
    phone().build = build;
    await onScreen(
      ({ native: { Text } }) => <Text>{`Developer ${__DEV__}`}</Text>,
      (app) => app.expectVisible({ text: `Developer ${build === 'debug'}` }),
    );
  });
});

it('waits as long as Maestro does when no run has shortened the waits', async () => {
  const { STORY_WAIT_CAP_MS } = process.env;
  delete process.env.STORY_WAIT_CAP_MS;
  try {
    await jest.isolateModulesAsync(async () => {
      const { driverFor: uncapped } = await import('./test-app');
      const app = uncapped(({ React, native: { Text } }) => {
        const [there, setThere] = React.useState(false);
        React.useEffect(() => void setTimeout(() => setThere(true), 900), []);
        return there ? <Text>Late</Text> : null;
      });
      await app.launch({ clearState: false });
      // Longer than this run's own cap, half a second.
      await app.expectVisible({ text: 'Late' });
      await app.stop();
    });
  } finally {
    process.env.STORY_WAIT_CAP_MS = STORY_WAIT_CAP_MS;
  }
});

it('drives an app that has no gesture library', async () => {
  await jest.isolateModulesAsync(async () => {
    jest.doMock('../../../src/jest/phone/installed', () => ({ installed: () => false }));
    const { driverFor: without } = await import('./test-app');
    jest.dontMock('../../../src/jest/phone/installed');
    const app = without(({ React, native: { Pressable, Text } }) => {
      const [sent, setSent] = React.useState(false);
      return (
        <Pressable accessibilityLabel="Send" onPress={() => setSent(true)}>
          <Text>{sent ? 'Sent' : 'Waiting'}</Text>
        </Pressable>
      );
    });
    await app.launch({ clearState: false });
    await app.tap({ text: 'Send' });
    await app.expectVisible({ text: 'Sent' });
    await app.swipe(null, 'left');
    await app.expectVisible({ text: 'Sent' });
    await app.stop();
  });
});

describe('a link', () => {
  it('starts a stopped app with it', async () => {
    const app = driverFor(Diary);
    await app.openLink('shop://one');
    await app.expectVisible({ text: 'started with shop://one' });
    // The app takes such links, one it opens itself too.
    expect([...phone().ownSchemes]).toEqual(['shop']);
    await app.openLink('https://shop.example/two');
    expect([...phone().ownSchemes]).toEqual(['shop']);
    await app.stop();
  });

  it('is told to a running app', () =>
    onScreen(Diary, async (app) => {
      await app.openLink('shop://one');
      await app.openLink('shop://two');
      await app.expectVisible({ text: 'started with null, link shop://one, link shop://two' });
    }));

  it('brings an app in the background to the front, once it has been told of the link', () =>
    onScreen(Diary, async (app) => {
      await app.background();
      await app.openLink('shop://one');
      expect(phone().running.appState).toBe('active');
      await app.expectVisible({ text: `started with null, ${leaving()}, link shop://one, active` });
    }));

  it('made for a debug build fails on a release build, saying what would be missing', async () => {
    phone().build = 'release';
    const debugOnly = (link: string) => (link.includes('login') ? 'it logs the app in' : null);
    await onScreen(
      Diary,
      async (app) => {
        await expect(app.openLink('shop://login?token=secret')).rejects.toThrow(
          /^shop:\/\/login is answered by a debug build of the app only \(it logs the app in\)/,
        );
        await app.openLink('shop://other');
        await app.expectVisible({ pattern: '.*link shop://other' });
      },
      { debugOnly },
    );
  });
});

it('has no way to the network but the phone’s, once the app starts', async () => {
  let why = '';
  await onScreen(
    ({ native: { Text } }) => {
      const ask = () => {
        try {
          jest.requireMock('node:http').get('http://127.0.0.1:9/');
        } catch (error) {
          why = String(error);
        }
      };
      return <Text onPress={ask}>Ask</Text>;
    },
    (app) => app.tap({ text: 'Ask' }),
  );
  expect(why).toContain('node:http.get is not on a phone');
  expect(phone().refused).toEqual(['node:http.get']);
});

describe('another app the app opens', () => {
  const Leaver: Screen = ({ native: { AppState, Linking, Text } }) => {
    const leave = () => void Linking.openURL('https://example.com/help');
    return (
      <>
        <Text onPress={leave}>Help</Text>
        <Text>{`Now ${AppState.currentState}`}</Text>
      </>
    );
  };

  it('is all a person sees, until Back', () =>
    onScreen(Leaver, async (app) => {
      await app.tap({ text: 'Help' });
      await app.expectVisible({ text: 'https://example.com/help' });
      await app.expectNotVisible({ text: 'Help' });
      expect(phone().running.appState).toBe('background');
      await app.back();
      await app.expectVisible({ text: 'Help' });
      expect(phone().running.appState).toBe('active');
    }));

  it('is behind the app once that is opened again, by itself or by a link', () =>
    onScreen(Leaver, async (app) => {
      await app.tap({ text: 'Help' });
      await app.background();
      await app.launch({ clearState: false, stopApp: false });
      await app.expectVisible({ text: 'Help' });
      expect(phone().running.appState).toBe('active');
      await app.tap({ text: 'Help' });
      await app.openLink('shop://one');
      await app.expectVisible({ text: 'Help' });
      expect(phone().running.appState).toBe('active');
    }));
});

describe('the Home key', () => {
  it('starts an app that is about to start, and sends it to the background', () =>
    onScreen(Diary, async (app) => {
      await app.background();
      expect(phone().running.appState).toBe('background');
    }));

  it('leaves nothing of the app on the screen, its dialogs included, until it is opened again', () =>
    onScreen(Diary, async (app) => {
      await app.expectVisible({ text: 'Count 0' });
      await app.background();
      expect(app.screenText()).toBe('(the app is in the background)');
      await expect(app.expectVisible({ text: 'Count 0' })).rejects.toThrow('not on screen');
      await expect(app.tap({ text: 'Count 0' })).rejects.toThrow('not on screen');
      await app.expectNotVisible({ text: 'Count 0' });
      phone().running.dialogs.push({ title: 'Sure?', message: '', buttons: [], cancelable: true });
      expect(await app.isVisible({ text: 'Sure?' })).toBe(false);
      // The key and a swipe go to the home screen, and nothing of them reaches the app.
      await app.back();
      await app.swipe(null, 'left');
      await app.scroll(null);
      expect(phone().running.dialogs).toHaveLength(1);
      phone().running.dialogs.pop();
      await app.launch({ clearState: false, stopApp: false });
      await app.expectVisible({ text: 'Count 0' });
      await app.expectVisible({ text: `started with null, ${leaving()}, active` });
    }));

  it('and a new start brings the app to the front', () =>
    onScreen(Diary, async (app) => {
      await app.background();
      await app.launch({ clearState: false });
      await app.expectVisible({ text: 'Count 0' });
    }));
});

/** A screen with a window over it that says how it was closed. */
const underWindow = (closes = true): Screen =>
  function UnderWindow({ React, native: { Modal, Text } }) {
    const [open, setOpen] = React.useState(true);
    return (
      <>
        <Text>Under</Text>
        <Modal visible={open} onRequestClose={closes ? () => setOpen(false) : undefined}>
          <Text>Over</Text>
        </Modal>
      </>
    );
  };

describe('going back', () => {
  it('closes a window over the app, which the app under it never hears of', () =>
    onScreen(underWindow(), async (app) => {
      await app.expectVisible({ text: 'Over' });
      await app.back();
      await app.expectVisible({ text: 'Under' });
    }));

  it('leaves a window that says nothing of closing', () =>
    onScreen(underWindow(false), async (app) => {
      await app.expectVisible({ text: 'Over' });
      await app.back();
      await app.expectVisible({ text: 'Over' });
    }));

  it('is a button on an iPhone where the story says so, and the key on Android all the same', () =>
    onScreen(
      ({ React, native: { Alert, Text } }) => {
        const [answer, setAnswer] = React.useState('nothing');
        const ask = () =>
          Alert.alert('Sure?', '', [{ text: 'Cancel', onPress: () => setAnswer('Cancel') }], {
            cancelable: true,
            onDismiss: () => setAnswer('the key'),
          });
        return <Text onPress={ask}>{`Answered ${answer}`}</Text>;
      },
      async (app) => {
        await app.tap({ text: 'Answered nothing' });
        await app.back({ iphone: { tap: 'Cancel' } });
        await app.expectVisible({ text: `Answered ${onAndroid() ? 'the key' : 'Cancel'}` });
      },
    ));

  it('waits for a window the last tap is about to open', () =>
    onScreen(
      ({ React, native: { Modal, Text } }) => {
        const [open, setOpen] = React.useState<boolean | null>(null);
        return (
          <>
            <Text onPress={() => setTimeout(() => setOpen(true), 150)}>Menu</Text>
            {open === false && <Text>Closed</Text>}
            <Modal visible={open === true} onRequestClose={() => setOpen(false)}>
              <Text>Over</Text>
            </Modal>
          </>
        );
      },
      async (app) => {
        await app.tap({ text: 'Menu' });
        await app.back();
        await app.expectVisible({ text: 'Closed' });
      },
    ));

  it('closes what the phone itself drew over the app, and tells the app', () =>
    onScreen(
      ({ React, native: { Share, Text } }) => {
        const [shared, setShared] = React.useState('');
        return (
          <Text onPress={() => Share.share({ message: 'Hi' }).then((how) => setShared(how.action))}>
            {`Share ${shared}`}
          </Text>
        );
      },
      async (app) => {
        await app.tap({ pattern: 'Share.*' });
        await app.expectVisible({ text: 'Hi' });
        await app.back();
        await app.expectVisible({
          text: `Share ${onAndroid() ? 'sharedAction' : 'dismissedAction'}`,
        });
      },
    ));

  it('closes a dialog that says nothing of being closed', () =>
    onScreen(Diary, async (app) => {
      await app.expectVisible({ text: 'Count 0' });
      const dialog = { title: 'Sheet', message: '', buttons: [], cancelable: true };
      phone().running.dialogs.push(dialog);
      await app.back();
      await app.expectVisible({ text: 'Count 0' });
    }));

  it('does nothing to a dialog that must be answered', () =>
    onScreen(
      ({ native: { Alert, Text } }) => <Text onPress={() => Alert.alert('Sure?')}>Ask</Text>,
      async (app) => {
        await app.tap({ text: 'Ask' });
        await app.back();
        await app.expectVisible({ text: 'Sure?' });
      },
    ));

  it('is the back key on Android; an iPhone without a back button or a stack has no way back', () =>
    onScreen(Diary, async (app) => {
      await app.expectVisible({ text: 'Count 0' });
      await app.back();
      await app.expectVisible({
        text: onAndroid() ? 'started with null, back' : 'started with null',
      });
    }));

  it('is the back button of the screen on an iPhone', () =>
    onScreen(
      ({ React, native: { Text } }) => {
        const [back, setBack] = React.useState(false);
        return <Text onPress={() => setBack(true)}>{back ? 'Went back' : 'Go back'}</Text>;
      },
      async (app) => {
        await app.expectVisible({ text: 'Go back' });
        await app.back();
        await app.expectVisible({ text: onAndroid() ? 'Go back' : 'Went back' });
      },
    ));

  it.each([
    ['takes the top screen of a stack away', {}, true],
    ['leaves a screen whose gesture is switched off', { gestureEnabled: false }, false],
    ['leaves a screen that does not listen', { onDismissed: undefined }, false],
  ])('by a swipe from the edge of an iPhone %s', (_what, props, goes) =>
    onScreen(
      ({ React, native: { Text, requireNativeComponent } }) => {
        const StackScreen = requireNativeComponent<Record<string, unknown>>('RNSScreen');
        const [dismissed, setDismissed] = React.useState(0);
        return (
          <StackScreen
            onDismissed={({ nativeEvent }: { nativeEvent: { dismissCount: number } }) =>
              setDismissed(nativeEvent.dismissCount)
            }
            {...props}
          >
            <Text>{`Dismissed ${dismissed}`}</Text>
          </StackScreen>
        );
      },
      async (app) => {
        await app.expectVisible({ text: 'Dismissed 0' });
        await app.back();
        await app.expectVisible({ text: `Dismissed ${goes && !onAndroid() ? 1 : 0}` });
      },
    ),
  );

  it.each([
    ['takes the screen away', true],
    ['is refused by a screen that switched the gesture off', false],
  ])('said to be a swipe, passes the back button of an iPhone by, and %s', (_what, enabled) =>
    onScreen(
      ({ React, native: { Text, requireNativeComponent } }) => {
        const StackScreen = requireNativeComponent<Record<string, unknown>>('RNSScreen');
        const [left, setLeft] = React.useState('here');
        return (
          <StackScreen gestureEnabled={enabled} onDismissed={() => setLeft('by a swipe')}>
            <Text onPress={() => setLeft('by the button')}>Go back</Text>
            <Text>{`Left ${left}`}</Text>
          </StackScreen>
        );
      },
      async (app) => {
        await app.expectVisible({ text: 'Left here' });
        await app.back({ iphone: 'swipe' });
        await app.expectVisible({
          text: enabled && !onAndroid() ? 'Left by a swipe' : 'Left here',
        });
      },
    ),
  );

  it('needs an app that runs', async () => {
    await expect(driverFor(Diary).back()).rejects.toThrow('the app is not running');
  });
});

describe('the phone', () => {
  it('goes offline and moves, as a story says', async () => {
    const app = driverFor(Diary);
    await app.setNetwork({ online: false });
    app.setLocation(13.5, -89.4);
    expect(phone()).toMatchObject({
      online: false,
      location: { latitude: 13.5, longitude: -89.4 },
    });
    expect(app.platform).toBe(phone().platform);
    // It has no keyboard to hide.
    await expect(app.hideKeyboard()).resolves.toBeUndefined();
  });

  it('lets time pass, whether or not the app runs', async () => {
    const app = driverFor(Diary);
    const took = async (ms: number) => {
      const began = Date.now();
      await app.wait(ms);
      return Date.now() - began;
    };
    // A timer may fire a hair early by the clock Date reads.
    expect(await took(100)).toBeGreaterThanOrEqual(98);
    await app.openLink('shop://one');
    expect(await took(100)).toBeGreaterThanOrEqual(98);
    await app.stop();
  });
});

describe('a fixture', () => {
  type Asked = { name: string; params: Record<string, string>; port?: number };
  /** A fixture service that answers with what it was asked, or fails when told to. */
  const service = async (steps: (url: string, asked: Asked[]) => Promise<void>): Promise<void> => {
    const asked: Asked[] = [];
    const server = createServer((request, response) => {
      let body = '';
      request.on('data', (part) => {
        body += part;
      });
      request.on('end', () => {
        const given = JSON.parse(body) as Asked;
        asked.push(Object.defineProperty(given, 'port', { value: request.socket.remotePort }));
        response.statusCode = given.name === 'broken' ? 500 : 200;
        response.end(given.name === 'broken' ? 'no backend' : JSON.stringify({ link: 'shop://x' }));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      await steps(`http://127.0.0.1:${(server.address() as AddressInfo).port}`, asked);
    } finally {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
  };

  it('is asked of the service, and its answer kept', () =>
    service(async (fixturesUrl, asked) => {
      const app = driverFor(Diary, { fixturesUrl });
      await app.runFixture('account', { kind: 'custodial' });
      expect(asked).toEqual([{ name: 'account', params: { kind: 'custodial' } }]);
      expect(app.outputs.account).toEqual({ link: 'shop://x' });
    }));

  // The service closes a connection left idle: a call on one it is just closing is reset, and
  // the story fails by chance.
  it('is asked for on a connection of its own', () =>
    service(async (fixturesUrl, asked) => {
      const app = driverFor(Diary, { fixturesUrl });
      for (let call = 0; call < 5; call += 1) await app.fixture('account', {});
      expect(new Set(asked.map(({ port }) => port)).size).toBe(5);
    }));

  it('fails the story with what the service said', () =>
    service(async (fixturesUrl) => {
      const app = driverFor(Diary, { fixturesUrl });
      await expect(app.fixture('broken', {})).rejects.toThrow(
        'story fixture "broken" failed (500): no backend',
      );
    }));

  it('about the phone is carried out here, whole or in part', () =>
    service(async (fixturesUrl, asked) => {
      const app = driverFor(Diary, {
        fixturesUrl,
        localFixtures: { fault: ({ name = '' }) => ({ name, on: 'true' }) },
        onPhone: (_name, { faults: _faults, ...rest }) => rest,
      });
      await app.fixture('fault', { name: 'down' });
      expect(app.outputs.fault).toEqual({ name: 'down', on: 'true' });
      expect(asked).toEqual([]);
      await app.fixture('account', { kind: 'custodial', faults: 'down' });
      expect(asked).toEqual([{ name: 'account', params: { kind: 'custodial' } }]);
    }));

  it('is followed by its flow on the phone, a developer switch too', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'driver-flow-'));
    const flow = join(folder, 'dev-switch.yaml');
    writeFileSync(flow, "appId: x\n---\n- openLink: ${output['dev-switch'].link}\n");
    try {
      await service(async (fixturesUrl, asked) => {
        const app = driverFor(Diary, { fixturesUrl, fixtureFlows: { 'dev-switch': flow } });
        await app.setDevSwitch('region-gate', false);
        expect(asked).toEqual([
          { name: 'dev-switch', params: { name: 'region-gate', on: 'false' } },
        ]);
        await app.expectVisible({ text: 'started with shop://x' });
        await app.stop();
      });
    } finally {
      rmSync(folder, { recursive: true });
    }
  });

  it('is asked over the computer’s own network, whatever the phone’s is', () =>
    service(async (fixturesUrl, asked) => {
      phone().online = false;
      await driverFor(Diary, { fixturesUrl }).fixture('account', {});
      expect(asked).toHaveLength(1);
      expect(host().fetch).not.toBe(globalThis.fetch);
    }));
});
