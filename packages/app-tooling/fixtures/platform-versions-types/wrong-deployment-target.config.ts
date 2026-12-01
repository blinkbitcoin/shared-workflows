// A numeric ios.deploymentTarget must be refused by withPlatformVersions'
// declarations alone. The call is not typed as ExpoConfig, whose own IOS would
// refuse the number too and hide a declaration that lets it through.
import { withPlatformVersions } from '@blinkbitcoin/app-tooling/expo/platform-versions';

export default withPlatformVersions({ ios: { bundleIdentifier: 'com.example.app', deploymentTarget: 27 } });
