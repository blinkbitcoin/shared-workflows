// Which part of the toolchain an app builds with, for the doctor: iOS,
// Android, both or neither, and how much each is needed on this machine.
//
// A requirement with `needs` (ios, android, or app for either) is checked at
// the level its platform has here:
//
//   skip      the repository builds no such thing (no react-native or expo
//             dependency; a bare app with no ios/ or android/ project; an Expo
//             app whose app.json expo.platforms leaves it out), or iOS on a
//             machine that is not a Mac, where Xcode cannot run;
//   required  a caller in .github/workflows builds it in CI: build-ios.yml or
//             build-android.yml, publish-internal.yml (which calls both), or
//             test-e2e.yml with that platform's suite on (Android by default,
//             iOS when its `ios` input is true or an expression);
//   optional  the app has the platform, but no caller builds it in CI, so a
//             missing tool warns and never fails.
//
// The stack is lib/native-stack.mts's rule, as check-contract reads it.
import path from 'node:path';

/** The two platforms an app builds for. */
export type Target = 'ios' | 'android';

/** How much a platform is needed on this machine. */
export type Level = 'skip' | 'optional' | 'required';

/** A level, and why. */
export interface Requirement {
  level: Level;
  reason: string;
}

/** `app` is either platform. */
export type PlatformScope = Record<Target | 'app', Requirement>;

/** The `with:` inputs the callers pass, keyed `workflow:input`. */
interface CallerInputs {
  get(key: string): string | undefined;
  has(key: string): boolean;
}

/** As much of check-contract's readConsumer result as the scope reads. */
export interface ScopeConsumer {
  root: string;
  pkg: object | null;
  deps: Record<string, unknown>;
  stack: { stack: string };
  uses: { has(workflow: string): boolean };
  inputs: CallerInputs;
}

type Exists = (file: string) => boolean;
type Read = (file: string) => string | null;

export const PLATFORM_NAMES: Record<Target, string> = { ios: 'iOS', android: 'Android' };
const BUILDS: Record<Target, string[]> = {
  ios: ['build-ios.yml', 'publish-internal.yml'],
  android: ['build-android.yml', 'publish-internal.yml'],
};
const E2E = 'test-e2e.yml';
const E2E_DEFAULT: Record<Target, boolean> = { ios: false, android: true };
const LEVELS: Level[] = ['skip', 'optional', 'required'];

/** app.json's expo.platforms, or null when it names none (Expo's default, both) or cannot be read. */
export function expoPlatforms(root: string, read: Read): unknown[] | null {
  const text = read(path.join(root, 'app.json'));
  if (text === null) return null;
  try {
    const platforms = (JSON.parse(text) as { expo?: { platforms?: unknown } } | null)?.expo?.platforms;
    return Array.isArray(platforms) ? platforms : null;
  } catch {
    return null;
  }
}

/**
 * Whether the repository's test-e2e.yml caller runs `target`'s suite: its
 * literal input, else the workflow's default. An expression, or a `with:` the
 * reader could not parse, may turn it on, so it counts.
 */
export function e2eRuns(inputs: CallerInputs, target: Target): boolean {
  const value = inputs.get(`${E2E}:${target}`) ?? (inputs.has(`${E2E}:*`) ? '${{ }}' : '');
  if (value === '') return E2E_DEFAULT[target];
  return value.includes('${{') || value === 'true';
}

/** Why the React Native app has no `target` build, or null when it has one. */
function noBuild(consumer: ScopeConsumer, target: Target, exists: Exists, read: Read) {
  if (consumer.stack.stack === 'bare') {
    return exists(path.join(consumer.root, target)) ? null : `there is no ${target}/ native project`;
  }
  const platforms = expoPlatforms(consumer.root, read);
  return platforms !== null && !platforms.includes(target) ? "app.json's expo.platforms leaves it out" : null;
}

/** The workflow that builds `target` in CI, or null when none does. */
function builtBy(consumer: ScopeConsumer, target: Target) {
  const direct = BUILDS[target].find((workflow) => consumer.uses.has(workflow));
  if (direct) return direct;
  return consumer.uses.has(E2E) && e2eRuns(consumer.inputs, target) ? E2E : null;
}

/**
 * `{ ios, android, app }`, each `{ level, reason }`, for `consumer` (what
 * check-contract's readConsumer returns) on a machine of `platform`. A null
 * consumer is a repository that could not be read: everything is required,
 * as nothing says otherwise.
 */
export function platformScope(
  consumer: ScopeConsumer | null,
  { platform = process.platform, exists, read }: { platform?: string; exists: Exists; read: Read },
): PlatformScope {
  if (consumer !== null && consumer.deps['react-native'] === undefined && consumer.deps.expo === undefined) {
    const why =
      consumer.pkg === null ? 'there is no package.json' : 'package.json has no react-native or expo dependency';
    return {
      ios: { level: 'skip', reason: `no iOS build in this repository (${why})` },
      android: { level: 'skip', reason: `no Android build in this repository (${why})` },
      app: { level: 'skip', reason: `no React Native app in this repository (${why})` },
    };
  }
  const scope = {} as PlatformScope;
  for (const target of ['ios', 'android'] as const) {
    const name = PLATFORM_NAMES[target];
    const missing = consumer === null ? null : noBuild(consumer, target, exists, read);
    const workflow = consumer === null ? null : builtBy(consumer, target);
    if (missing !== null) scope[target] = { level: 'skip', reason: `no ${name} build in this repository (${missing})` };
    else if (target === 'ios' && platform !== 'darwin')
      scope[target] = { level: 'skip', reason: `iOS builds need macOS, and this machine is ${platform}` };
    else if (consumer === null)
      scope[target] = { level: 'required', reason: 'the repository could not be read, so every tool is checked' };
    else if (workflow === null)
      scope[target] = { level: 'optional', reason: `optional: no caller builds ${name} in CI` };
    else scope[target] = { level: 'required', reason: `${workflow} builds ${name}` };
  }
  const { ios, android } = scope;
  const top = LEVELS.indexOf(ios.level) >= LEVELS.indexOf(android.level) ? ios : android;
  if (top.level === 'skip') scope.app = { level: 'skip', reason: `${ios.reason}; ${android.reason}` };
  else if (top.level === 'optional')
    scope.app = { level: 'optional', reason: 'optional: no caller builds iOS or Android in CI' };
  else scope.app = top;
  return scope;
}
