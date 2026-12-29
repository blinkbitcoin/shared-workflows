/* React Native as the app has it in a page: what a phone does to it, and what it asks a phone. */
import * as React from 'react';
import { act } from 'react';
import type * as Library from '../../../src/web-app/page/react-native.app.ts';
import { phone, storyPhone } from '../../../src/web-app/phone/phone.ts';
import { draw, drawn, soon, touch } from '../page.ts';

type Part = React.ComponentType<Record<string, unknown>>;
type Parts = Record<'TextInput' | 'TouchableNativeFeedback' | 'RefreshControl' | 'Text', Part>;
// react-native-web comes without types.
const native = require('../../../src/web-app/page/react-native.app.ts') as typeof Library;
const { TextInput, TouchableNativeFeedback, RefreshControl, Text } = native as unknown as Parts;
const windows = () => [...document.querySelectorAll<HTMLElement>('[role="dialog"]')];

beforeEach(() => {
  phone.opened.length = 0;
  storyPhone.foreground?.(null);
});

it('is the app’s: on Android, with the rest of react-native-web', () => {
  expect((native as unknown as { Platform: { OS: string } }).Platform.OS).toBe('android');
  expect(Text).toBeDefined();
  expect(native.ReactNativeVersion.version).toEqual({ major: 0, minor: 0, patch: 0 });
});

describe('a link', () => {
  it('reaches the app that is open, until it stops listening', () => {
    const heard: string[] = [];
    const listener = native.Linking.addEventListener('url', ({ url }) => heard.push(url));
    storyPhone.openLink?.('app://a');
    listener.remove();
    storyPhone.openLink?.('app://b');
    expect(heard).toEqual(['app://a']);
  });

  it('is in the page’s address when it started the app', async () => {
    expect(await native.Linking.getInitialURL()).toBeNull();
    history.replaceState(null, '', '/?link=app%3A%2F%2Fpay');
    expect(await native.Linking.getInitialURL()).toBe('app://pay');
    history.replaceState(null, '', '/');
  });

  it('of the app’s own goes to the phone, and is written down', async () => {
    expect(await native.Linking.canOpenURL()).toBe(true);
    await native.Linking.openURL('https://a.example');
    await native.Linking.openSettings();
    await native.Linking.sendIntent('SETTINGS');
    expect(phone.opened).toEqual(['https://a.example', 'settings:', 'intent:SETTINGS']);
  });
});

it('hears of the background once, and not of anything else', () => {
  const heard: string[] = [];
  const changes = native.AppState.addEventListener('change', (state) => heard.push(state));
  native.AppState.addEventListener('memoryWarning', (state) => heard.push(state)).remove();
  storyPhone.background?.(null);
  storyPhone.background?.(null);
  expect(native.AppState.currentState).toBe('background');
  storyPhone.foreground?.(null);
  changes.remove();
  expect(heard).toEqual(['background', 'active']);
});

describe('the Back key', () => {
  it('asks the last listener first, and leaves the app when none answers', () => {
    const heard: string[] = [];
    const first = native.BackHandler.addEventListener('back', () => void heard.push('first'));
    const last = native.BackHandler.addEventListener('back', () => {
      heard.push('last');
      return true;
    });
    storyPhone.back?.(null);
    last.remove();
    last.remove();
    storyPhone.back?.(null);
    first.remove();
    expect([heard, phone.state]).toEqual([['last', 'first'], 'background']);
  });

  it('closes what is over the app before the app hears of it', async () => {
    const heard = jest.fn(() => true);
    const listener = native.BackHandler.addEventListener('back', heard);
    native.Alert.alert('Hello', '', [], { cancelable: true });
    storyPhone.back?.(null);
    expect(windows()).toEqual([]);

    const field = document.body.appendChild(document.createElement('input'));
    field.focus();
    storyPhone.back?.(null);
    await soon();
    expect(native.Keyboard.isVisible()).toBe(false);
    field.remove();

    const modal = document.body.appendChild(document.createElement('div'));
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    const escaped = jest.fn();
    document.addEventListener('keydown', ({ key }) => escaped(key), { once: true });
    storyPhone.back?.(null);
    modal.remove();
    expect(escaped).toHaveBeenCalledWith('Escape');
    expect(heard).not.toHaveBeenCalled();
    listener.remove();
  });
});

it('shares with the phone’s sheet, and goes on at once', async () => {
  for (const content of [{ message: 'hello' }, { url: 'https://a.example' }, { title: 'A' }, {}]) {
    expect((await native.Share.share(content)).action).toBe('sharedAction');
    expect(windows()[0]?.textContent).toBe(`Sharing${Object.values(content)[0] ?? ''}`);
    storyPhone.back?.(null);
  }
  expect(phone.opened[0]).toBe('share:{"message":"hello"}');
});

it('fails by name on what React Native took out, or this has no stand-in for', () => {
  const parts = native as unknown as Record<string, Record<string, unknown>>;
  // React Native 0.88 fails on the name itself.
  expect(() => parts.InteractionManager?.runAfterInteractions).toThrow('InteractionManager');
  for (const name of [
    ...['Alert', 'AppState', 'BackHandler', 'DevSettings', 'Keyboard', 'Linking'],
    ...['PermissionsAndroid', 'Settings', 'Share', 'Systrace', 'ToastAndroid'],
  ])
    expect(() => parts[name]?.noSuchPart).toThrow(`${name}.noSuchPart has no stand-in`);
});

it('asks for text on no Android phone', () => {
  native.Alert.prompt('Name?', 'Yours', () => {});
  expect(windows()).toEqual([]);
});

it('allows everything, stores no settings and traces nothing', async () => {
  const { PermissionsAndroid, Settings, Systrace, DevSettings } = native;
  const { CAMERA } = PermissionsAndroid.PERMISSIONS as Record<string, string>;
  expect(CAMERA).toBe('android.permission.CAMERA');
  expect([await PermissionsAndroid.check(), await PermissionsAndroid.request()]).toEqual([
    true,
    'granted',
  ]);
  expect(await PermissionsAndroid.requestMultiple(['a', 'b'])).toEqual({
    a: 'granted',
    b: 'granted',
  });
  Settings.set();
  Settings.clearWatch();
  expect([Settings.get(), Settings.watchKeys()]).toEqual([undefined, 0]);
  Systrace.beginEvent();
  Systrace.endEvent();
  expect(Systrace.isEnabled()).toBe(false);
  DevSettings.addMenuItem();
  // jsdom goes nowhere, and says so.
  const said = jest.spyOn(console, 'error').mockImplementation(() => {});
  DevSettings.reload();
  expect(said).toHaveBeenCalledTimes(1);
  said.mockRestore();
  expect(native.unstable_batchedUpdates((what) => what, 'now')).toBe('now');
  const toast = jest.spyOn(console, 'info').mockImplementation(() => {});
  native.ToastAndroid.show('saved');
  expect(toast).toHaveBeenCalledWith('[web] toast: saved');
  toast.mockRestore();
});

describe('a text field', () => {
  const type = (id: string, data: string | null) =>
    drawn(id).dispatchEvent(
      Object.assign(new Event('beforeinput', { bubbles: true, cancelable: true }), { data }),
    );

  it('refuses what Android’s number keys cannot type', async () => {
    const { remove, again } = await draw(<TextInput testID="field" keyboardType="number-pad" />);
    expect([type('field', '1'), type('field', 'a')]).toEqual([true, false]);
    await again(<TextInput testID="field" />);
    expect(type('field', 'a')).toBe(true);
    await remove();
  });

  it('goes by the newer name for its keys before the older one', async () => {
    const { remove } = await draw(
      <>
        <TextInput testID="number" inputMode="numeric" />
        <TextInput testID="amount" inputMode="decimal" />
        <TextInput testID="phone" inputMode="tel" />
        <TextInput testID="words" inputMode="text" keyboardType="number-pad" />
      </>,
    );
    const takes = (id: string) => [type(id, '1'), type(id, ','), type(id, 'x')];
    expect(['number', 'amount', 'phone', 'words'].map(takes)).toEqual([
      [true, false, false],
      [true, true, false],
      [true, true, false],
      [true, true, true],
    ]);
    await remove();
  });

  it('brings no keyboard up when it has keys of its own', async () => {
    const { remove } = await draw(
      <>
        <TextInput testID="own" inputMode="none" />
        <TextInput testID="hidden" showSoftInputOnFocus={false} />
        <TextInput testID="plain" inputMode="text" showSoftInputOnFocus={false} />
      </>,
    );
    const opens = (id: string) => {
      act(() => drawn(id).focus());
      return native.Keyboard.isVisible();
    };
    expect(['own', 'hidden', 'plain'].map(opens)).toEqual([false, false, true]);
    await remove();
    await soon();
  });

  it('says which field has the focus, and takes it away', async () => {
    const { remove } = await draw(<TextInput testID="field" />);
    const { State } = native.TextInput as unknown as {
      State: { currentlyFocusedInput: () => unknown; blurTextInput: (field: unknown) => void };
    };
    expect(State.currentlyFocusedInput()).toBeNull();
    act(() => drawn('field').focus());
    expect(State.currentlyFocusedInput()).toBe(drawn('field'));
    act(() => State.blurTextInput(drawn('field')));
    expect(State.currentlyFocusedInput()).toBeNull();
    await remove();
  });

  it('has Android’s room at its sides, unless the app gives it its own', async () => {
    const { remove } = await draw(
      <>
        <TextInput testID="plain" />
        <TextInput testID="own" style={{ padding: 1 }} />
      </>,
    );
    const padding = (id: string) => getComputedStyle(drawn(id)).paddingLeft;
    expect([padding('plain'), padding('own')]).toEqual(['4px', '1px']);
    await remove();
  });

  it('gives itself to the app, by either kind of ref', async () => {
    const [ref, called] = [React.createRef<HTMLElement>(), jest.fn()];
    const { remove } = await draw(
      <>
        <TextInput testID="one" ref={ref} />
        <TextInput testID="two" ref={called} />
      </>,
    );
    expect(ref.current).toBe(drawn('one'));
    expect(called).toHaveBeenCalledWith(drawn('two'));
    await remove();
  });
});

describe('a list pulled down', () => {
  const pull = async (from: number | null, to: number | null) => {
    const list = drawn('row').closest('[data-testid="list"]') as HTMLElement;
    await act(async () => {
      touch(list, 'touchstart', from === null ? [] : [[0, from]]);
      touch(list, 'touchend', to === null ? [] : [[0, to]]);
    });
  };
  const list = (props: object) => (
    <div data-testid="list">
      <RefreshControl refreshing={false} {...props}>
        <Text testID="row">row</Text>
      </RefreshControl>
    </div>
  );

  it('refreshes when it is at its top and pulled far enough', async () => {
    const onRefresh = jest.fn();
    const { again, remove } = await draw(list({ onRefresh }));
    await pull(0, 200);
    expect(onRefresh).toHaveBeenCalledTimes(1);
    await pull(0, 50);
    await pull(null, 200);
    await pull(0, null);
    drawn('list').scrollTop = 40;
    await pull(0, 200);
    drawn('list').scrollTop = 0;
    expect(onRefresh).toHaveBeenCalledTimes(1);
    await again(list({ onRefresh, enabled: false }));
    await pull(0, 200);
    await again(list({}));
    await pull(0, 200);
    expect(onRefresh).toHaveBeenCalledTimes(1);
    await remove();
  });
});

it('has Android’s button, without its ripple, and a value to animate', async () => {
  const Value = () => {
    const value = native.useAnimatedValue(3) as { __getValue: () => number };
    return <Text testID="value">{value.__getValue()}</Text>;
  };
  const pressed = jest.fn();
  expect(TouchableNativeFeedback).toBeDefined();
  const { Ripple, canUseNativeForeground } = native.TouchableNativeFeedback;
  expect([Ripple(), canUseNativeForeground()]).toEqual([null, false]);
  const { remove } = await draw(
    <TouchableNativeFeedback onPress={pressed} background={Ripple()} useForeground>
      <Text testID="button">
        <Value />
      </Text>
    </TouchableNativeFeedback>,
  );
  await act(async () => drawn('button').click());
  expect([pressed.mock.calls.length, drawn('value').textContent]).toEqual([1, '3']);
  await remove();
});

it('draws a native view nothing here knows as an empty box, and says so once', async () => {
  const said = jest.spyOn(console, 'info').mockImplementation(() => {});
  const Unknown = native.requireNativeComponent('RNThing') as React.ComponentType<object>;
  const { remove } = await draw([<Unknown key="a" />, <Unknown key="b" />]);
  expect(document.querySelectorAll('[data-native="RNThing"]')).toHaveLength(2);
  expect(said.mock.calls).toEqual([['[web] native view with no web version: RNThing']]);
  const commands = native.codegenNativeCommands({ supportedCommands: ['focus'] });
  expect(commands.focus?.()).toBeUndefined();
  said.mockRestore();
  await remove();
});
