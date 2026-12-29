/* What the app's settings give the stand-ins that say something about the app. */
import { page } from '../page.ts';

type Settings = Parameters<typeof page>[0];
const load = (settings: Settings) => {
  page(settings);
  jest.resetModules();
  return {
    config: require('../../../src/web-app/phone/config.ts').default,
    device: require('../../../src/web-app/phone/device-info.ts').default,
    modules: require('../../../src/web-app/phone/native-modules.ts'),
    platform: require('../../../src/web-app/page/platform-android.ts').default,
  };
};

it('is the app’s version, its configuration and where its bundle came from', () => {
  const { config, device, modules, platform } = load({
    version: '2.3.4',
    build: '56',
    env: { API_KEY: 'none' },
    metroPort: 8082,
    reactNative: '0.88.2',
  });
  expect(config).toEqual({ API_KEY: 'none' });
  expect(device.getReadableVersion()).toBe('2.3.4.56');
  expect([device.getVersion(), device.getBuildNumber()]).toEqual(['2.3.4', '56']);
  const source = modules.TurboModuleRegistry.getEnforcing('SourceCode');
  expect(source.getConstants().scriptURL).toBe('http://10.0.2.2:8082/index.bundle');
  expect(platform.constants.reactNativeVersion).toEqual({ major: 0, minor: 88, patch: 2 });
});

it('has something to say when the app gave nothing', () => {
  const { config, device, platform } = load({});
  expect(config).toEqual({});
  expect(device.getReadableVersion()).toBe('1.0.0.1');
  expect(platform.constants.reactNativeVersion).toEqual({ major: 0, minor: 0, patch: 0 });
});

it('tells the app it runs on Android', () => {
  const { platform } = load({});
  expect(platform.OS).toBe('android');
  expect(platform.select({ android: 1, native: 2, default: 3 })).toBe(1);
  expect(platform.select({ ios: 0, native: 2, default: 3 })).toBe(2);
  expect(platform.select({ ios: 0, default: 3 })).toBe(3);
  const { versionOf } = require('../../../src/web-app/page/platform-android.ts');
  expect(versionOf('')).toEqual({ major: 0, minor: 0, patch: 0 });
  expect(versionOf('1')).toEqual({ major: 1, minor: 0, patch: 0 });
});

describe('a native module', () => {
  it('is the app’s own, once its setup added it', () => {
    const { modules } = load({});
    expect(modules.TurboModuleRegistry.get('Lock')).toBeNull();
    modules.addNativeModules({ Lock: { isOpen: () => true } });
    const lock = modules.TurboModuleRegistry.get('Lock');
    expect(lock.isOpen()).toBe(true);
    lock.addListener('opened');
    lock.removeListeners(1);
    expect(() => lock.shut).toThrow('Lock.shut has no stand-in');
  });

  it('fails by name when nobody added it', () => {
    const { modules } = load({});
    expect(() => modules.TurboModuleRegistry.getEnforcing('Other').go).toThrow('Other.go');
  });
});
