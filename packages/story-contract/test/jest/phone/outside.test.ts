/*
 * Leaving the app and coming back: an address or a page of settings the app hands to the phone,
 * what is then over the app, and what the app hears of it.
 */
import { AppState, Linking, Platform } from 'react-native';
import {
  appGoes,
  comeToFront,
  leaveFor,
  overTheApp,
  schemeOf,
} from '../../../src/jest/phone/outside';
import { phone } from '../../../src/jest/phone/phone';
import { outOfTheBox, startWith } from '../../../src/jest/phone/testing';

const android = Platform.OS === 'android';
const onTop = () => phone().running.dialogs.at(-1);
/** What Back does to a window that can be closed: it goes, and whoever opened it is told. */
const back = () => phone().running.dialogs.pop()?.onDismiss?.();
/** What the app hears of itself from here on. */
const heard = () => {
  const states: string[] = [];
  AppState.addEventListener('change', (state) => states.push(state));
  return states;
};
const LEAVING = android ? ['background'] : ['inactive', 'background'];

beforeEach(outOfTheBox);

describe('an address the phone opens', () => {
  const EVERY_PHONE = [
    'https://example.com/a',
    'http://example.com',
    'tel:1',
    'sms:1',
    'mailto:a@b',
  ];
  const THIS_PHONE = android ? ['geo:1,2', 'market://details'] : ['maps://?q=a', 'itms-apps://a'];

  it.each([...EVERY_PHONE, ...THIS_PHONE])(
    'covers the app until a person comes back: %s',
    async (url) => {
      const states = heard();
      expect(await Linking.canOpenURL(url)).toBe(true);
      await Linking.openURL(url);
      expect(phone().opened).toEqual([url]);
      expect(onTop()).toMatchObject({ message: url, buttons: [], cancelable: true });
      expect(AppState.currentState).toBe('background');
      back();
      expect(phone().running.dialogs).toEqual([]);
      expect(AppState.currentState).toBe('active');
      expect(states).toEqual([...LEAVING, 'active']);
    },
  );

  it('is one at a time: the next takes the place of the one before', async () => {
    const states = heard();
    await Linking.openURL('https://example.com/a');
    await Linking.openURL('https://example.com/b');
    expect(phone().running.dialogs).toMatchObject([{ message: 'https://example.com/b' }]);
    expect(states).toEqual(LEAVING);
  });

  it('is left by opening the app again, which does nothing to an app in front', async () => {
    await Linking.openURL('https://example.com');
    comeToFront();
    expect(phone().running.dialogs).toEqual([]);
    const states = heard();
    comeToFront();
    expect(states).toEqual([]);
  });

  it('stays over what the app puts up meanwhile, which is there once a person is back', async () => {
    const own = { title: 'Welcome back', message: '', buttons: [], cancelable: false };
    await Linking.openURL('https://example.com');
    overTheApp(own);
    expect(onTop()).toMatchObject({ message: 'https://example.com' });
    // The app coming to the front behind it is not in front.
    appGoes('active');
    expect(AppState.currentState).toBe('background');
    back();
    expect(phone().running.dialogs).toEqual([own]);
  });
});

describe('an address nothing on the phone opens', () => {
  it.each(['chat://one', 'example.com', android ? 'maps://?q=a' : 'geo:1,2'])(
    'is refused, and the app stays where it is: %s',
    async (url) => {
      expect(await Linking.canOpenURL(url)).toBe(false);
      await expect(Linking.openURL(url)).rejects.toThrow(
        android ? 'No Activity found to handle Intent' : `Unable to open URL: ${url}`,
      );
      expect(phone().opened).toEqual([]);
      expect(AppState.currentState).toBe('active');
    },
  );

  it('opens once the test has put an app for it on the phone', async () => {
    phone().otherApps.add('chat');
    expect(await Linking.canOpenURL('CHAT://one')).toBe(true);
    await Linking.openURL('chat://one');
    expect(onTop()?.message).toBe('chat://one');
  });

  it.each([
    ['', 'Invalid URL: cannot be empty'],
    [undefined, 'Invalid URL: should be a string. Was: undefined'],
  ])('is no address at all: %j', (url, why) => {
    expect(() => Linking.openURL(url as string)).toThrow(why);
    expect(() => Linking.canOpenURL(url as string)).toThrow(why);
  });
});

it('a link of the app’s own comes back to the app, which never leaves', async () => {
  phone().ownSchemes.add('shop');
  const links: string[] = [];
  Linking.addEventListener('url', ({ url }) => links.push(url));
  expect(await Linking.canOpenURL('shop://one')).toBe(true);
  await Linking.openURL('shop://one');
  expect(links).toEqual(['shop://one']);
  expect(phone().opened).toEqual(['shop://one']);
  expect(AppState.currentState).toBe('active');
});

describe('the settings', () => {
  it('are another app too, by either library', async () => {
    await Linking.openSettings();
    expect(onTop()?.message).toBe('settings:');
    expect(AppState.currentState).toBe('background');
    back();
    await startWith('react-native-permissions').openSettings();
    expect(phone().opened).toEqual(['settings:', 'settings:']);
    expect(AppState.currentState).toBe('background');
  });

  if (android)
    it('open at a page by an intent, on Android, when there is one', async () => {
      await Linking.sendIntent('android.settings.NFC_SETTINGS');
      expect(phone().opened).toEqual(['intent:android.settings.NFC_SETTINGS']);
      expect(AppState.currentState).toBe('background');
      back();
      await expect(Linking.sendIntent('shop.OPEN')).rejects.toThrow(
        'Could not launch Intent with action shop.OPEN.',
      );
      expect(AppState.currentState).toBe('active');
    });
  else
    it('take no intent on an iPhone, which has none', async () => {
      await expect(Linking.sendIntent('android.settings.NFC_SETTINGS')).rejects.toThrow(
        'Unsupported',
      );
      expect(phone().opened).toEqual([]);
    });
});

describe('what the app hears of itself', () => {
  it('is each change once, until it stops listening', () => {
    const states: string[] = [];
    const listening = AppState.addEventListener('change', (state) => states.push(state));
    appGoes('active');
    appGoes('background');
    appGoes('background');
    appGoes('active');
    expect(states).toEqual([...LEAVING, 'active']);
    listening.remove();
    appGoes('background');
    expect(states).toHaveLength(LEAVING.length + 1);
  });

  it(`${android ? 'is that its window lost the person and got them back, on Android' : 'is nothing of its window, on an iPhone'}`, () => {
    const told: string[] = [];
    const listening = (['blur', 'focus'] as const).map((type) =>
      AppState.addEventListener(type, (...with_) => told.push([type, ...with_].join())),
    );
    appGoes('background');
    appGoes('active');
    expect(told).toEqual(android ? ['blur', 'focus'] : []);
    for (const each of listening) each.remove();
    appGoes('background');
    expect(told).toHaveLength(android ? 2 : 0);
  });

  it('is never that memory runs short, and no event React Native does not have', () => {
    const told = jest.fn();
    const listening = AppState.addEventListener('memoryWarning', told);
    appGoes('background');
    listening.remove();
    expect(told).not.toHaveBeenCalled();
    expect(() => AppState.addEventListener('resume' as 'change', told)).toThrow(
      'Trying to subscribe to unknown event: resume',
    );
  });
});

it('an app that has ended leaves for nowhere', () => {
  phone().running.ended = true;
  leaveFor('https://example.com');
  expect(phone().opened).toEqual([]);
  expect(phone().running.dialogs).toEqual([]);
});

it.each([
  ['shop://one', 'shop'],
  ['MAILTO:a@b', 'mailto'],
  ['no scheme', null],
])('the scheme of %s is %s', (url, scheme) => {
  expect(schemeOf(url)).toBe(scheme);
});
