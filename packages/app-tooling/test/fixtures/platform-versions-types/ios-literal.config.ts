// A fresh ios literal, not spread from config.ios, without deploymentTarget:
// it shares no property with what withPlatformVersions reads.
import type { ConfigContext, ExpoConfig } from 'expo/config';
import { withPlatformVersions } from '@blinkbitcoin/app-tooling/expo/platform-versions';

export default ({ config }: ConfigContext): ExpoConfig =>
  withPlatformVersions({ ...config, name: 'App', slug: 'app', ios: { bundleIdentifier: 'com.example.app' } });
