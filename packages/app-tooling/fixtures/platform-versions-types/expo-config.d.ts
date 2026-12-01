// A copy of the parts of Expo's own `expo/config` types (@expo/config-types
// 57.0.2, build/ExpoConfig.d.ts, and @expo/config's ConfigContext) that
// app.config.ts touches, kept in their shape: IOS and Android are interfaces,
// which is what matters, because an interface has no index signature and so
// does not satisfy `Record<string, unknown>`. This repository installs no Expo.
declare module 'expo/config' {
  export interface ExpoConfig {
    name: string;
    slug: string;
    runtimeVersion?: string | {
      policy: 'nativeVersion' | 'sdkVersion' | 'appVersion' | 'fingerprint';
    };
    version?: string;
    ios?: IOS;
    android?: Android;
    plugins?: (string | [] | [string] | [string, any])[];
  }
  export interface IOS {
    bundleIdentifier?: string;
    buildNumber?: string;
    deploymentTarget?: string;
    runtimeVersion?: string | {
      policy: 'nativeVersion' | 'sdkVersion' | 'appVersion' | 'fingerprint';
    };
  }
  export interface Android {
    package?: string;
    versionCode?: number;
    runtimeVersion?: string | {
      policy: 'nativeVersion' | 'sdkVersion' | 'appVersion' | 'fingerprint';
    };
  }
  export type ConfigContext = {
    projectRoot: string;
    staticConfigPath: string | null;
    packageJsonPath: string | null;
    config: Partial<ExpoConfig>;
  };
}
