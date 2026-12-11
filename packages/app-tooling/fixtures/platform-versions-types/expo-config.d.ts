// A copy of the parts of Expo's own `expo/config` types (@expo/config-types
// 58.0.3, build/ExpoConfig.d.ts, and @expo/config's ConfigContext) that
// app.config.ts touches, kept in their shape: IOS and Android are interfaces,
// which is what matters, because an interface has no index signature and so
// does not satisfy `Record<string, unknown>`. This repository installs no Expo.
declare module 'expo/config' {
  export interface ExpoConfig {
    name: string;
    slug: string;
    scheme?: string | string[];
    orientation?: 'default' | 'portrait' | 'landscape';
    userInterfaceStyle?: 'light' | 'dark' | 'automatic';
    icon?: string;
    extra?: { [k: string]: any };
    updates?: {
      enabled?: boolean;
      checkAutomatically?: 'ON_ERROR_RECOVERY' | 'ON_LOAD' | 'WIFI_ONLY' | 'NEVER';
      fallbackToCacheTimeout?: number;
      url?: string;
      codeSigningCertificate?: string;
      codeSigningMetadata?: { alg?: 'rsa-v1_5-sha256'; keyid?: string };
      requestHeaders?: { [k: string]: any };
    };
    web?: Web;
    experiments?: { baseUrl?: string; typedRoutes?: boolean };
    runtimeVersion?: string | {
      policy: 'nativeVersion' | 'sdkVersion' | 'appVersion' | 'fingerprint';
    };
    version?: string;
    ios?: IOS;
    android?: Android;
    plugins?: (string | [] | [string] | [string, any])[];
  }
  export interface Web {
    output?: 'single' | 'static' | 'server';
    favicon?: string;
    bundler?: 'webpack' | 'metro';
    [k: string]: any;
  }
  export interface IOSIcons {
    light?: string;
    dark?: string;
    tinted?: string;
  }
  export interface IOS {
    icon?: string | IOSIcons;
    version?: string;
    bundleIdentifier?: string;
    buildNumber?: string;
    deploymentTarget?: string;
    supportsTablet?: boolean;
    associatedDomains?: string[];
    runtimeVersion?: string | {
      policy: 'nativeVersion' | 'sdkVersion' | 'appVersion' | 'fingerprint';
    };
  }
  export interface Android {
    version?: string;
    package?: string;
    versionCode?: number;
    adaptiveIcon?: {
      foregroundImage?: string;
      monochromeImage?: string;
      backgroundImage?: string;
      backgroundColor?: string;
    };
    predictiveBackGestureEnabled?: boolean;
    intentFilters?: {
      autoVerify?: boolean;
      action: string;
      data?: AndroidIntentFiltersData | AndroidIntentFiltersData[];
      category?: string | string[];
    }[];
    runtimeVersion?: string | {
      policy: 'nativeVersion' | 'sdkVersion' | 'appVersion' | 'fingerprint';
    };
  }
  export interface AndroidIntentFiltersData {
    scheme?: string;
    host?: string;
    pathPrefix?: string;
  }
  export type ConfigContext = {
    projectRoot: string;
    staticConfigPath: string | null;
    packageJsonPath: string | null;
    config: Partial<ExpoConfig>;
  };
}
