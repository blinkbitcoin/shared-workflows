// An app's app.config.ts as docs/consumer-guide.md shows it ("Platform
// versions"), with the fingerprint runtime version an app with OTA updates sets
// and an iOS and Android block of its own. ExpoConfig has to type the object
// literal through withPlatformVersions, or `policy: 'fingerprint'` widens to
// string and tsc refuses the configuration.
import type { ConfigContext, ExpoConfig } from 'expo/config';
import { withPlatformVersions } from '@blinkbitcoin/app-tooling/expo/platform-versions';

export default ({ config }: ConfigContext): ExpoConfig =>
  withPlatformVersions({
    ...config,
    name: 'App',
    slug: 'app',
    runtimeVersion: { policy: 'fingerprint' },
    ios: { ...config.ios, bundleIdentifier: 'com.example.app' },
    android: { ...config.android, package: 'com.example.app' },
    plugins: [...(config.plugins ?? []), ['expo-build-properties', { ios: { deploymentTarget: '27.0' } }]],
  });
