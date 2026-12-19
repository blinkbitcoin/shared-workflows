// A copy of blinkbitcoin/react-native-mobile-template's app.config.ts at
// 3ca933fce0e8c0bb92766c880cc9cc03f24f6e73, the commit test/integration/consumer.json
// pins, with test/integration/consumer-migrations/0001 applied: the way the
// template calls withPlatformVersions, a fresh ios literal without deploymentTarget.
import type { ConfigContext, ExpoConfig } from 'expo/config';
import { withPlatformVersions } from '@blinkbitcoin/app-tooling/expo/platform-versions';

const variant = process.env.APP_VARIANT === 'production' ? 'production' : 'development';
const isDev = variant === 'development';
const iosBundleId = process.env.IOS_BUNDLE_ID || 'sv.blink.reactnativemobiletemplate';
const androidPackage = process.env.ANDROID_PACKAGE || 'sv.blink.reactnativemobiletemplate';
const otaEnabled = process.env.OTA_ENABLED === 'true';
const buildStamp = `${variant}-${process.env.GITHUB_SHA?.slice(0, 7) ?? 'local'}-${new Date().toISOString().slice(0, 10)}`;
const webDomain = process.env.EXPO_PUBLIC_WEB_DOMAIN;

export default ({ config }: ConfigContext): ExpoConfig =>
  withPlatformVersions({
    ...config,
    name: isDev ? 'RN Mobile Template (dev)' : 'RN Mobile Template',
    slug: 'react-native-mobile-template',
    scheme: 'rnmt',
    version: process.env.APP_VERSION || '0.0.0',
    orientation: 'portrait',
    userInterfaceStyle: 'automatic',
    icon: './assets/icon.png',
    ios: {
      bundleIdentifier: isDev ? `${iosBundleId}.dev` : iosBundleId,
      buildNumber: process.env.APP_BUILD_NUMBER || '1',
      supportsTablet: false,
      associatedDomains: webDomain ? [`applinks:${webDomain}`] : [],
    },
    android: {
      package: isDev ? `${androidPackage}.dev` : androidPackage,
      versionCode: Number(process.env.APP_BUILD_NUMBER || 1),
      adaptiveIcon: {
        foregroundImage: './assets/android-icon-foreground.png',
        backgroundImage: './assets/android-icon-background.png',
        monochromeImage: './assets/android-icon-monochrome.png',
        backgroundColor: '#E6F4FE',
      },
      predictiveBackGestureEnabled: false,
      intentFilters: webDomain
        ? [
            {
              action: 'VIEW',
              autoVerify: true,
              data: [{ scheme: 'https', host: webDomain, pathPrefix: '/' }],
              category: ['BROWSABLE', 'DEFAULT'],
            },
          ]
        : [],
    },
    web: { bundler: 'metro', output: 'static', favicon: './assets/favicon.png' },
    runtimeVersion: { policy: 'fingerprint' },
    updates: otaEnabled
      ? {
          enabled: true,
          ...(process.env.EXPO_UPDATES_URL ? { url: process.env.EXPO_UPDATES_URL } : {}),
          checkAutomatically: 'ON_LOAD',
          fallbackToCacheTimeout: 0,
          requestHeaders: { 'expo-channel-name': 'production' },
          codeSigningCertificate: './certs/expo-updates-cert.pem',
          codeSigningMetadata: { keyid: 'main', alg: 'rsa-v1_5-sha256' },
        }
      : { enabled: false },
    experiments: {
      typedRoutes: true,
      ...(process.env.EXPO_PUBLIC_BASE_URL ? { baseUrl: process.env.EXPO_PUBLIC_BASE_URL } : {}),
    },
    extra: { variant, otaEnabled, buildStamp },
    plugins: [
      'expo-router',
      'expo-localization',
      'expo-secure-store',
      'expo-sqlite',
      'expo-updates',
      ['./plugins/with-build-stamp', { stamp: buildStamp }],
      './plugins/with-android-release-signing',
      './plugins/with-android-release-abis',
      './plugins/with-android-gradle-jvm-args',
      [
        'expo-splash-screen',
        {
          image: './assets/splash-icon.png',
          imageWidth: 200,
          resizeMode: 'contain',
          backgroundColor: '#ffffff',
          dark: { backgroundColor: '#0b0b0f' },
        },
      ],
      ['expo-font', { fonts: ['./assets/fonts/Inter-Variable.ttf'] }],
    ],
  });
