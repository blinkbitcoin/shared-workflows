// What is over the app, and the way out of it: the windows the phone draws, other apps, the
// browser and the settings, and what the app hears as it leaves the front and comes back.
import { phone, type SystemDialog } from './phone';

/**
 * The schemes something on a phone out of the box answers to: the browser, the dialer, the
 * messages, the mail, the maps and the store. What a person installs beside them is the test's
 * to say (phone().otherApps).
 */
const OUT_OF_THE_BOX = {
  android: ['http', 'https', 'tel', 'sms', 'smsto', 'mailto', 'geo', 'market'],
  ios: ['http', 'https', 'tel', 'sms', 'mailto', 'facetime', 'maps', 'itms-apps'],
} as const;

export const schemeOf = (url: string): string | null =>
  /^([a-z][a-z0-9+.-]*):/i.exec(url)?.[1]?.toLowerCase() ?? null;

const onThePhone = (scheme: string): boolean =>
  (OUT_OF_THE_BOX[phone().platform] as readonly string[]).includes(scheme) ||
  phone().otherApps.has(scheme);

/** Who takes an address: another app, this app itself, or nobody on the phone. */
export const takerOf = (url: string): 'another app' | 'the app' | null => {
  const scheme = schemeOf(url);
  if (scheme === null) return null;
  if (onThePhone(scheme)) return 'another app';
  return phone().ownSchemes.has(scheme) ? 'the app' : null;
};

/** A link of this scheme reached the app, which therefore takes them. A web page does not say so. */
export const notedAsOwn = (url: string): void => {
  const scheme = schemeOf(url);
  if (scheme !== null && !onThePhone(scheme)) phone().ownSchemes.add(scheme);
};

/**
 * The app comes to the front or leaves it, and its listeners are told, each change once
 * (React Native's RCTAppState.mm and AppStateModule.kt). An iPhone passes through `inactive`
 * on its way out and not on its way back; Android says that the window lost the person's
 * attention or got it, which an iPhone never does. Behind another app it cannot be in front.
 */
export const appGoes = (state: 'active' | 'background'): void => {
  const { running, platform } = phone();
  if (running.appState === state || (state === 'active' && running.outside)) return;
  const through = platform === 'ios' && state === 'background' ? ['inactive', state] : [state];
  for (const each of through as (typeof running.appState)[]) {
    running.appState = each;
    for (const listener of [...running.appStateListeners]) listener(each);
  }
  if (platform === 'ios') return;
  for (const told of [...running.windowListeners[state === 'active' ? 'focus' : 'blur']]) told();
};

/** A window the phone draws over the app: on top of it, and under another app that is over both. */
export const overTheApp = (window: SystemDialog): void => {
  const { dialogs, outside } = phone().running;
  dialogs.splice(outside ? dialogs.indexOf(outside) : dialogs.length, 0, window);
};

/** A window that was closed by the app and not by a person, who takes it away by closing it. */
export const takenAway = (window: SystemDialog): void => {
  const { dialogs } = phone().running;
  if (dialogs.includes(window)) dialogs.splice(dialogs.indexOf(window), 1);
};

/** The app is opened again, or a person went back to it: whatever it had left for is gone. */
export const comeToFront = (): void => {
  const { running } = phone();
  if (running.outside) takenAway(running.outside);
  running.outside = null;
  appGoes('active');
};

/**
 * The app hands the phone an address or a page of settings, and another app is in front. The
 * virtual phone runs no other app, so its window reads what was opened and nothing of it. It
 * stays until a person goes back (Android's key, an iPhone's way back to the app) or the app
 * is opened again. What it leaves for next takes the window's place.
 */
export const leaveFor = (address: string): void => {
  const { running, opened } = phone();
  // An app that has ended opens nothing any more.
  if (running.ended) return;
  opened.push(address);
  if (running.outside) takenAway(running.outside);
  running.outside = {
    title: '',
    message: address,
    buttons: [],
    cancelable: true,
    onDismiss: comeToFront,
  };
  running.dialogs.push(running.outside);
  appGoes('background');
};
