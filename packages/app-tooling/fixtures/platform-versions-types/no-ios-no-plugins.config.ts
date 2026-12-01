// Neither ios nor plugins: nothing of what withPlatformVersions reads.
import type { ExpoConfig } from 'expo/config';
import { withPlatformVersions } from '@blinkbitcoin/app-tooling/expo/platform-versions';

export default (): ExpoConfig => withPlatformVersions({ name: 'App', slug: 'app', version: '1.0.0' });
