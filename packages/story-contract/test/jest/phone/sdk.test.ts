/*
 * The phone's features and the vendor libraries, as the app meets them on a phone out of the
 * box (no finger enrolled, no NFC, nobody who picks a photo) and on one a test has given them.
 */
import { Platform } from 'react-native';
import { killApp, moveTo, phone } from '../../../src/jest/phone/phone';
import { addNativeModules } from '../../../src/jest/phone/sdk';
import { moment, outcome, outOfTheBox, startWith } from '../../../src/jest/phone/testing';

const android = Platform.OS === 'android';
beforeEach(outOfTheBox);

describe('the in-app browser', () => {
  const PAGE = 'https://example.com/page';
  const start = () => startWith('react-native-inappbrowser-reborn').default;
  const onTop = () => phone().running.dialogs.at(-1);
  const wayOut = () => onTop()?.buttons[0];
  /** What a person's tap on the way out does: the window goes, then the button acts. */
  const tapWayOut = () => phone().running.dialogs.pop()?.buttons[0]?.onPress?.();

  it('covers the app with the page until a person closes it', async () => {
    const browser = start();
    expect(await browser.isAvailable()).toBe(true);
    const visit = browser.open(PAGE);
    expect(phone().opened).toEqual([PAGE]);
    expect(onTop()).toMatchObject({ message: PAGE, cancelable: true });
    expect(await outcome(visit)).toBe('nothing');
    tapWayOut();
    expect(await visit).toMatchObject({ type: 'cancel' });
  });

  it('closes by Back or a swipe down as by its button', async () => {
    const visit = start().open(PAGE);
    phone().running.dialogs.pop()?.onDismiss?.();
    expect(await visit).toMatchObject({ type: 'cancel' });
  });

  it('answers “dismiss” when the app closes it itself, and the window goes', async () => {
    const browser = start();
    const visit = browser.open(PAGE);
    browser.close();
    expect(await visit).toEqual({ type: 'dismiss' });
    expect(phone().running.dialogs).toEqual([]);
  });

  it('closes nothing when none is open', () => {
    const dialog = { title: 'other', message: '', buttons: [], cancelable: false };
    phone().running.dialogs.push(dialog);
    start().close();
    expect(phone().running.dialogs).toEqual([dialog]);
  });

  it('leaves a dialog under it where it was, once a person closed it', async () => {
    const under = { title: 'under', message: '', buttons: [], cancelable: false };
    phone().running.dialogs.push(under);
    const visit = start().open(PAGE);
    tapWayOut();
    await visit;
    expect(phone().running.dialogs).toEqual([under]);
  });

  it('is gone with the app that opened it: the next start can open one', async () => {
    const browser = start();
    void browser.open(PAGE);
    killApp();
    const next = browser.open(`${PAGE}/2`);
    expect(onTop()?.message).toBe(`${PAGE}/2`);
    browser.close();
    expect(await next).toEqual({ type: 'dismiss' });
  });

  if (android) {
    it('puts the app in the background while it is up, on Android', async () => {
      const heard: string[] = [];
      phone().running.appStateListeners.add((state) => heard.push(state));
      const visit = start().open(PAGE);
      expect(phone().running.appState).toBe('background');
      tapWayOut();
      expect(await visit).toEqual({ type: 'cancel', message: 'chrome tabs activity closed' });
      expect(heard).toEqual(['background', 'active']);
    });

    it('answers the first “cancel” when a second is opened, and the second never, on Android', async () => {
      const browser = start();
      const [first, second] = [browser.open(PAGE), browser.open(`${PAGE}/2`)];
      expect(await first).toEqual({ type: 'cancel' });
      expect(phone().running.dialogs).toHaveLength(1);
      const third = browser.open(`${PAGE}/3`);
      browser.close();
      expect(await outcome(second)).toBe('nothing');
      expect(await outcome(third)).toBe('nothing');
    });

    it('is left by “Close tab”, on Android', () => {
      void start().open(PAGE, { dismissButtonStyle: 'cancel' });
      expect(wayOut()?.text).toBe('Close tab');
    });
  } else {
    it('leaves the app active while it is up, on an iPhone', async () => {
      const visit = start().open(PAGE);
      expect(phone().running.appState).toBe('active');
      tapWayOut();
      expect(await visit).toEqual({ type: 'cancel' });
    });

    it('refuses a second while one is up, on an iPhone', async () => {
      const browser = start();
      void browser.open(PAGE);
      await expect(browser.open(PAGE)).rejects.toMatchObject({ code: 'InAppBrowser' });
    });

    it.each([
      [undefined, 'Close'],
      [{}, 'Done'],
      [{ dismissButtonStyle: 'cancel' }, 'Cancel'],
    ])('is left by the word the app asked for, on an iPhone: %j', (options, word) => {
      void start().open(PAGE, options);
      expect(wayOut()?.text).toBe(word);
    });
  }
});

describe('the fingerprint reader', () => {
  const start = () => startWith('react-native-fingerprint-scanner').default;
  const onTop = () => phone().running.dialogs.at(-1);
  /** What a person's tap on the prompt's button does: the prompt goes, then the button acts. */
  const tapCancel = () => phone().running.dialogs.pop()?.buttons[0]?.onPress?.();
  const enrol = (...atPrompts: ('confirm' | 'leave')[]) =>
    Object.assign(phone().biometrics, { enrolled: true, atPrompts });

  it('has nobody enrolled, out of the box', async () => {
    const enrolled = { name: 'FingerprintScannerNotEnrolled' };
    await expect(start().isSensorAvailable()).rejects.toMatchObject(enrolled);
    await expect(start().authenticate({})).rejects.toMatchObject(enrolled);
  });

  it('says so of a phone with no sensor, whoever would be enrolled', async () => {
    enrol();
    phone().biometrics.sensor = null;
    const none = {
      name: android ? 'FingerprintScannerNotSupported' : 'FingerprintScannerNotAvailable',
    };
    await expect(start().isSensorAvailable()).rejects.toMatchObject(none);
    await expect(start().authenticate({})).rejects.toMatchObject(none);
  });

  it(`names the sensor, ${android ? 'Biometrics on Android' : 'by its kind on an iPhone'}`, async () => {
    enrol();
    expect(await start().isSensorAvailable()).toBe(android ? 'Biometrics' : 'Touch ID');
    phone().biometrics.sensor = 'face';
    expect(await start().isSensorAvailable()).toBe(android ? 'Biometrics' : 'Face ID');
  });

  it('lets an enrolled person in, who confirms at once unless a test says otherwise', async () => {
    enrol();
    const reader = start();
    expect(await reader.authenticate({ description: 'Open the vault' })).toBe(true);
    expect(onTop()).toBeUndefined();
    expect(reader.release()).toBeUndefined();
  });

  it('shows the prompt, with what the app says it is for, while nobody confirms', async () => {
    enrol('leave');
    const asked = start().authenticate({ description: 'Open the vault' });
    expect(await outcome(asked)).toBe('nothing');
    // Back or a tap beside it closes Android's prompt; an iPhone's has only its button.
    expect(onTop()).toMatchObject({ cancelable: android, buttons: [{ text: 'Cancel' }] });
    expect([onTop()?.title, onTop()?.message]).toContain('Open the vault');
    tapCancel();
    await expect(asked).rejects.toMatchObject({ name: 'UserCancel' });
  });

  if (android) {
    it('is left by Back too, which the library names another way', async () => {
      enrol('leave');
      const asked = start().authenticate({ description: 'Open the vault' });
      phone().running.dialogs.pop()?.onDismiss?.();
      await expect(asked).rejects.toMatchObject({ name: 'UserFallback' });
    });
  }

  it('asks a person prompt by prompt, who confirms once a test has nothing more to say', async () => {
    enrol('confirm', 'leave');
    const reader = start();
    expect(await reader.authenticate({})).toBe(true);
    const second = reader.authenticate({});
    expect(await outcome(second)).toBe('nothing');
    tapCancel();
    await expect(second).rejects.toMatchObject({ name: 'UserCancel' });
    expect(await reader.authenticate({})).toBe(true);
  });

  it('is taken away by the app on Android, and left where it is on an iPhone', async () => {
    enrol('leave');
    const reader = start();
    const asked = reader.authenticate({ description: 'Open the vault' });
    reader.release();
    if (android) await expect(asked).rejects.toMatchObject({ name: 'SystemCancel' });
    else expect(await outcome(asked)).toBe('nothing');
    expect(phone().running.dialogs).toHaveLength(android ? 0 : 1);
  });

  if (!android) {
    it('says nothing of what it is for when it is a face it looks for', async () => {
      enrol('leave');
      phone().biometrics.sensor = 'face';
      void start().authenticate({ description: 'Open the vault' });
      expect(onTop()).toMatchObject({ title: 'Face ID', message: '' });
    });
  }
});

describe('the password manager', () => {
  const start = () => startWith('react-native-credentials-manager');
  const ann = { username: 'ann', password: 'one' };

  it('has nothing to sign in with before anything was saved', async () => {
    await expect(start().signIn()).rejects.toMatchObject({ code: 'ERROR' });
  });

  if (android) {
    it('takes no password on an Android phone without one', async () => {
      await expect(start().signUpWithPassword(ann)).rejects.toMatchObject({
        code: 'NO_CREATE_OPTION',
      });
      expect(phone().passwordManager.saved).toEqual([]);
    });

    it('gives back the password saved last, on an Android phone with one', async () => {
      phone().passwordManager.present = true;
      await start().signUpWithPassword(ann);
      const bob = { username: 'bob', password: 'two' };
      expect(await start().signUpWithPassword(bob)).toEqual({ type: 'password', ...bob });
      expect(await start().signIn()).toEqual({ type: 'password', ...bob });
    });

    it('is handed nothing by an app that was killed', async () => {
      phone().passwordManager.present = true;
      const library = start();
      killApp();
      expect(await outcome(library.signUpWithPassword(ann))).toBe('nothing');
      expect(phone().passwordManager.saved).toEqual([]);
    });
  } else {
    it('takes no password from an app on an iPhone at all', async () => {
      phone().passwordManager.present = true;
      await expect(start().signUpWithPassword(ann)).rejects.toThrow('not supported on iOS');
    });
  }
});

describe('the boot splash', () => {
  it('is gone once the app runs', async () => {
    const library = startWith('react-native-bootsplash');
    await library.hide({ fade: true });
    // Answered at once, not promised: a promise reads as "still up".
    expect(library.isVisible()).toBe(false);
    expect(library.default.isVisible()).toBe(false);
    expect(() => library.default.useHideAnimation).toThrow('is not simulated');
  });
});

describe('the photos', () => {
  const pick = () =>
    startWith('react-native-image-picker').launchImageLibrary({ mediaType: 'photo' });
  /** The library's own code, over what the phone answers it. */
  const reader = () => {
    jest.resetModules();
    return jest.requireActual('rn-qr-generator').default;
  };
  const codesIn = (uri: string) => reader().detect({ uri });

  it('are left without a pick, out of the box', async () => {
    expect(await pick()).toEqual({ didCancel: true });
  });

  it('are told to a function the app gives as well', async () => {
    const told = jest.fn();
    await startWith('react-native-image-picker').launchImageLibrary({}, told);
    expect(told.mock.calls).toEqual([[{ didCancel: true }]]);
  });

  it('give the one a person picks, and the codes that are in it', async () => {
    phone().photo = { codes: ['a code'] };
    const { assets } = await pick();
    expect(assets).toHaveLength(1);
    expect(await codesIn(assets[0].uri)).toMatchObject({ values: ['a code'], type: 'QRCode' });
  });

  it('may have several codes in them, of which an iPhone reads one', async () => {
    phone().photo = { codes: ['one', 'two'] };
    const { assets } = await pick();
    expect((await codesIn(assets[0].uri)).values).toEqual(android ? ['one', 'two'] : ['one']);
  });

  it('may have none', async () => {
    phone().photo = { codes: [] };
    const { assets } = await pick();
    expect(await codesIn(assets[0].uri)).toEqual({ values: [], type: android ? '' : 'QRCode' });
  });

  it('are looked through only when they are there', async () => {
    const missing = android
      ? 'IMAGE_NOT_FOUND'
      : expect.objectContaining({ message: 'QRCode uri or base64 are missing' });
    await expect(codesIn('file:///nowhere.jpg')).rejects.toEqual(missing);
    phone().photo = { codes: ['a code'] };
    await expect(codesIn('file:///nowhere.jpg')).rejects.toEqual(missing);
  });

  it('are not drawn by the phone', async () => {
    await expect(reader().generate({ value: 'a code' })).rejects.toThrow('is not simulated');
  });
});

describe('the location', () => {
  const start = () => startWith('@react-native-community/geolocation').default;
  const at = (latitude: number, longitude: number) => ({
    coords: expect.objectContaining({ latitude, longitude }),
    timestamp: expect.any(Number),
  });
  const [FINE, COARSE] = android
    ? ['android.permission.ACCESS_FINE_LOCATION', 'android.permission.ACCESS_COARSE_LOCATION']
    : ['ios.permission.LOCATION_WHEN_IN_USE', 'ios.permission.LOCATION_ALWAYS'];
  const DENIED = { code: 1, PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 };

  it('is where a story put the phone, told later and not during the call', async () => {
    phone().location = { latitude: 1, longitude: 2 };
    const once = jest.fn();
    const library = start();
    library.setRNConfiguration({ skipPermissionRequests: true });
    library.getCurrentPosition(once);
    expect(once).not.toHaveBeenCalled();
    await moment();
    expect(once.mock.calls).toEqual([[at(1, 2)]]);
    const { coords } = once.mock.calls[0][0];
    // As much as each phone says of it (RNCGeolocation.mm, BaseLocationManager.java).
    const said = ['accuracy', 'altitude', 'heading', 'latitude', 'longitude', 'speed'];
    expect(Object.keys(coords).toSorted()).toEqual(
      android ? said : ['accuracy', 'altitude', 'altitudeAccuracy', ...said.slice(2)],
    );
  });

  it('is told again to who watches it each time the phone moves, till they stop', async () => {
    const [first, second] = [jest.fn(), jest.fn()];
    const library = start();
    moveTo({ latitude: 1, longitude: 2 });
    const watch = library.watchPosition(first);
    expect(library.watchPosition(second)).not.toBe(watch);
    await moment();
    moveTo({ latitude: 3, longitude: 4 });
    await moment();
    expect(first.mock.calls).toEqual([[at(1, 2)], [at(3, 4)]]);
    moveTo({ latitude: 5, longitude: 6 });
    library.clearWatch(watch);
    await moment();
    expect(first).toHaveBeenCalledTimes(2);
    expect(second).toHaveBeenLastCalledWith(at(5, 6));
    library.stopObserving();
    moveTo({ latitude: 7, longitude: 8 });
    await moment();
    expect(second).toHaveBeenCalledTimes(3);
  });

  it('is kept from an app the person refused it, which is told so', async () => {
    phone().permissions.set(FINE, 'blocked');
    const [found, refused] = [jest.fn(), jest.fn()];
    const library = start();
    library.getCurrentPosition(found, refused);
    library.watchPosition(found, refused);
    library.requestAuthorization(found, refused);
    // One that does not listen for it hears nothing.
    library.getCurrentPosition(found);
    await moment();
    expect(found).not.toHaveBeenCalled();
    expect(refused).toHaveBeenCalledTimes(3);
    expect(refused).toHaveBeenLastCalledWith(expect.objectContaining(DENIED));
    // The other of the phone's two permissions for it will do.
    phone().permissions.set(COARSE, 'granted');
    library.getCurrentPosition(found, refused);
    library.requestAuthorization(found, refused);
    library.requestAuthorization();
    await moment();
    expect(found).toHaveBeenCalledTimes(2);
  });
});

describe('Firebase', () => {
  it('has the one app', () => {
    expect(startWith('@react-native-firebase/app').getApp().name).toBe('[DEFAULT]');
  });

  describe('App Check', () => {
    const token = async () => {
      const library = startWith('@react-native-firebase/app-check');
      new library.ReactNativeFirebaseAppCheckProvider().configure({});
      return library.getToken(await library.initializeAppCheck());
    };

    it('gives a debug build a token on any phone', async () => {
      expect((await token()).token).toBeTruthy();
    });

    it('gives a release build one only on a phone that can vouch for it', async () => {
      phone().build = 'release';
      await expect(token()).rejects.toMatchObject({ code: 'appCheck/token-error' });
      phone().attested = true;
      expect((await token()).token).toBeTruthy();
    });
  });

  it('takes every analytics call and answers none', async () => {
    const analytics = startWith('@react-native-firebase/analytics');
    const instance = analytics.getAnalytics();
    expect(instance).toEqual({});
    expect(analytics.default()).toEqual({});
    expect(analytics.logEvent(instance, 'opened')).toBeUndefined();
    // A module can be awaited (a lazy import is), so it is no promise itself.
    expect(await analytics).toBe(analytics);
    expect(analytics[Symbol.iterator]).toBeUndefined();
    expect(analytics.__esModule).toBe(true);
  });

  it('keeps each error the app reports, with where in the app it came from', () => {
    const { getCrashlytics, recordError, log } = startWith('@react-native-firebase/crashlytics');
    const error = new Error('broken');
    error.stack = [
      'Error: broken',
      '  at lib (/repo/node_modules/lib/b.js:2)',
      '  at here (/repo/src/a.ts:1)',
      '  at node:internal/process/task_queues:95:5',
      '  at new Promise (<anonymous>)',
    ].join('\n');
    recordError(getCrashlytics(), error);
    const bare = new TypeError('no trace');
    bare.stack = undefined;
    recordError(getCrashlytics(), bare);
    recordError(getCrashlytics(), 'only words');
    log(getCrashlytics(), 'a note is no error');
    expect(phone().reported).toEqual([
      'Error: broken at here (/repo/src/a.ts:1)',
      'TypeError: no trace',
      'only words',
    ]);
  });
});

describe('cryptography', () => {
  it('is real: a hash is the hash of what it is given', () => {
    const library = startWith('react-native-quick-crypto');
    for (const { createHash } of [library, library.default])
      expect(createHash('sha256').update('abc').digest('hex')).toBe(
        'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
      );
    expect(library.default.Buffer.from('a').toString('hex')).toBe('61');
    expect(library.subtle.digest).toBeDefined();
  });
});

describe('a native module of the app’s own', () => {
  const holder = globalThis as { __phoneModules?: unknown };
  const before = holder.__phoneModules;
  afterEach(() => {
    holder.__phoneModules = before;
  });

  it('stands beside the phone’s, made anew by every start of the app', () => {
    holder.__phoneModules = undefined;
    const make = jest.fn(() => ({ Thermometer: { read: () => 21 } }));
    addNativeModules(make);
    addNativeModules(() => ({ Barometer: { read: () => 1013 } }));
    const NAME = 'react-native/Libraries/BatchedBridge/NativeModules';
    for (const starts of [1, 2]) {
      const modules = startWith(NAME).default;
      expect([modules.Thermometer.read(), modules.Barometer.read()]).toEqual([21, 1013]);
      expect(modules.NfcManager).toBeDefined();
      expect(make).toHaveBeenCalledTimes(starts);
    }
  });
});
