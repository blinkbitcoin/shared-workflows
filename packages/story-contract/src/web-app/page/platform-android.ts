import { Platform as Web } from 'react-native-web';
import { settings } from '../phone/settings.ts';

/** `0.88.2` as React Native says it. */
export const versionOf = (text: string) => {
  const [major, minor, patch] = [...text.split('.'), '0', '0'].map(Number);
  return { major, minor, patch };
};

/** An Android 16 phone, as far as the app can ask. */
export const Platform = {
  ...Web,
  OS: 'android' as const,
  Version: 36,
  isTesting: false,
  isTV: false,
  constants: {
    Version: 36,
    Release: '16',
    Model: 'web',
    Brand: 'web',
    reactNativeVersion: versionOf(settings.reactNative),
  },
  select: <T>(spec: Record<string, T>): T | undefined =>
    'android' in spec ? spec.android : 'native' in spec ? spec.native : spec.default,
};
export default Platform;
