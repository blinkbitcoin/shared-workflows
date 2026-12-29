/* The small stand-ins: a phone with nothing enrolled, no accounts, and every permission. */

import * as bootsplash from '../../../src/web-app/phone/bootsplash.ts';
import clipboard from '../../../src/web-app/phone/clipboard.ts';
import CloudStorage from '../../../src/web-app/phone/cloud-storage.ts';
import * as credentials from '../../../src/web-app/phone/credentials.ts';
import fingerprint from '../../../src/web-app/phone/fingerprint.ts';
import firebase, { getApp } from '../../../src/web-app/phone/firebase-app.ts';
import * as appCheck from '../../../src/web-app/phone/firebase-app-check.ts';
import * as messaging from '../../../src/web-app/phone/firebase-messaging.ts';
import geolocation from '../../../src/web-app/phone/geolocation.ts';
import { GoogleSignin } from '../../../src/web-app/phone/google-signin.ts';
import haptics from '../../../src/web-app/phone/haptics.ts';
import { launchImageLibrary } from '../../../src/web-app/phone/image-picker.ts';
import * as localize from '../../../src/web-app/phone/localize.ts';
import nfc from '../../../src/web-app/phone/nfc.ts';
import * as permissions from '../../../src/web-app/phone/permissions.ts';
import qr from '../../../src/web-app/phone/qr-generator.ts';
import screenguard from '../../../src/web-app/phone/screenguard.ts';
import { generateSecureRandom } from '../../../src/web-app/phone/securerandom.ts';

it('grants every permission, by the names Android and an iPhone have for them', async () => {
  const { ANDROID, IOS } = permissions.PERMISSIONS as Record<string, Record<string, string>>;
  expect([ANDROID?.CAMERA, IOS?.CAMERA]).toEqual([
    'android.permission.CAMERA',
    'ios.permission.CAMERA',
  ]);
  expect(await permissions.check()).toBe('granted');
  expect(await permissions.request()).toBe('granted');
  await permissions.openSettings();
});

it('is in the United States, and speaks English', () => {
  expect(localize.getLocales()[0]?.languageTag).toBe('en-US');
  const best = (tags: string[]) => localize.findBestLanguageTag(tags)?.languageTag;
  expect([best(['es', 'EN']), best(['en', 'en-US']), best(['en-GB', 'es']), best([])]).toEqual([
    'EN',
    'en-US',
    undefined,
    undefined,
  ]);
  expect(localize.findBestAvailableLanguage(['en'])?.isRTL).toBe(false);
  expect(localize.getNumberFormatSettings().decimalSeparator).toBe('.');
  expect([localize.getCountry(), localize.getCurrencies()]).toEqual(['US', ['USD']]);
  expect(localize.getTimeZone()).toMatch(/./);
  expect([localize.getCalendar(), localize.uses24HourClock(), localize.usesMetricSystem()]).toEqual(
    ['gregorian', false, false],
  );
});

it('holds what was copied', async () => {
  expect(await clipboard.hasString()).toBe(false);
  clipboard.setString('copied');
  expect([await clipboard.hasString(), await clipboard.getString()]).toEqual([true, 'copied']);
});

it('is where it is, for whoever asks or watches', () => {
  const heard: object[] = [];
  geolocation.setRNConfiguration();
  geolocation.requestAuthorization(() => heard.push({ allowed: true }));
  geolocation.requestAuthorization();
  geolocation.getCurrentPosition((position) => heard.push(position));
  expect(geolocation.watchPosition((position) => heard.push(position))).toBe(1);
  const here = { coords: { latitude: 37.4219983, longitude: -122.084 } };
  expect(heard).toEqual([{ allowed: true }, here, here]);
  geolocation.clearWatch();
  geolocation.stopObserving();
});

it('has no finger enrolled, no saved login, no card reader and no pictures', async () => {
  await expect(fingerprint.isSensorAvailable()).rejects.toMatchObject({
    name: 'FingerprintScannerNotEnrolled',
  });
  await expect(fingerprint.authenticate()).rejects.toThrow('No fingerprints enrolled.');
  fingerprint.release();
  await expect(credentials.signIn()).rejects.toMatchObject({ code: 'ERROR' });
  await expect(credentials.signUpWithPassword()).rejects.toMatchObject({
    code: 'NO_CREATE_OPTION',
  });
  expect([await nfc.isSupported(), await nfc.isEnabled()]).toEqual([false, false]);
  await nfc.start();
  await nfc.cancelTechnologyRequest();
  expect(await launchImageLibrary()).toEqual({ didCancel: true });
  expect([await qr.detect(), await qr.generate()]).toEqual([{ values: [] }, {}]);
});

it('has no account with Google or with a cloud', async () => {
  GoogleSignin.configure();
  expect(await GoogleSignin.hasPlayServices()).toBe(false);
  expect([GoogleSignin.getCurrentUser(), GoogleSignin.hasPreviousSignIn()]).toEqual([null, false]);
  const cloud = new (CloudStorage as unknown as new () => ReturnType<typeof CloudStorage>)();
  cloud.setProviderOptions();
  expect(await cloud.isCloudAvailable()).toBe(false);
  expect(() => (cloud as unknown as { readFile: unknown }).readFile).toThrow('no stand-in');
});

it('is reached by no message, and says so to nobody', async () => {
  expect([getApp().name, firebase.app().name]).toEqual(['[DEFAULT]', '[DEFAULT]']);
  new appCheck.ReactNativeFirebaseAppCheckProvider().configure();
  expect(await appCheck.initializeAppCheck()).toEqual({});
  expect(await appCheck.getToken()).toEqual({ token: 'browser-app-check' });
  expect(messaging.getMessaging()).toEqual({});
  expect([await messaging.requestPermission(), await messaging.hasPermission()]).toEqual([1, 1]);
  expect(await messaging.getToken()).toBe('browser');
  expect(await messaging.getInitialNotification()).toBeNull();
  messaging.onMessage()();
  messaging.setBackgroundMessageHandler();
});

it('shakes, hides its splash and guards its screen without a word', async () => {
  haptics.trigger();
  await bootsplash.hide();
  expect(await bootsplash.isVisible()).toBe(false);
  await Promise.all([screenguard.initSettings(), screenguard.register(), screenguard.unregister()]);
  expect(await generateSecureRandom(8)).toHaveLength(8);
});
