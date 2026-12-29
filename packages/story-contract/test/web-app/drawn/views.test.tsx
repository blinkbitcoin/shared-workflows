/* The native views a page draws its own way. */
import * as React from 'react';
import { Text } from 'react-native-web';
import { BlurView } from '../../../src/web-app/drawn/blur.tsx';
import { Camera, CameraType } from '../../../src/web-app/drawn/camera.tsx';
import { Carousel } from '../../../src/web-app/drawn/carousel.tsx';
import { getDefaultHeaderHeight } from '../../../src/web-app/drawn/header-height.ts';
import { LinearGradient } from '../../../src/web-app/drawn/linear-gradient.tsx';
import { NativeStackView } from '../../../src/web-app/drawn/native-stack.tsx';
import toBrowser from '../../../src/web-app/drawn/style.ts';
import ViewShot, { type captureRef } from '../../../src/web-app/drawn/view-shot.tsx';
import { WebView } from '../../../src/web-app/drawn/webview.tsx';
import { draw, drawn, soon } from '../page.ts';

const mockProps = jest.fn();
jest.mock(
  'react-native-reanimated-carousel',
  () => ({
    Carousel: (props: object) => {
      mockProps(props);
      return null;
    },
  }),
  { virtual: true },
);
jest.mock(
  '@react-navigation/native-stack/lib/module/views/NativeStackView.js',
  () => ({ NativeStackView: () => null }),
  { virtual: true },
);

it('draws a gradient the way it runs, with its stops', async () => {
  const across = { start: { x: 0, y: 0 }, end: { x: 1, y: 0 } };
  const Gradient = LinearGradient as React.ComponentType<Record<string, unknown>>;
  const { remove } = await draw(
    <>
      <Gradient testID="down" colors={['red', 'blue']} />
      <Gradient testID="across" colors={['red', 'blue']} locations={[0.25]} {...across} />
    </>,
  );
  const image = (id: string) => drawn(id).style.backgroundImage.replaceAll(' ', '');
  expect(image('down')).toBe('linear-gradient(180deg,red,blue)');
  expect(image('across')).toBe('linear-gradient(90deg,red25%,blue)');
  await remove();
});

it('says what it does not draw: the camera and a web page', async () => {
  expect(CameraType.Back).toBe('back');
  const { remove } = await draw([<Camera key="a" />, <WebView key="b" />]);
  expect(document.body.textContent).toBe(
    'camera (not drawn in a browser)web page (not drawn in a browser)',
  );
  await remove();
});

it('blurs what is behind, and has a picture to share of any view', async () => {
  const shot = React.createRef<{ capture: typeof captureRef }>();
  const { remove } = await draw(
    <ViewShot ref={shot}>
      <BlurView>
        <Text>inside</Text>
      </BlurView>
      <BlurView blurAmount={3} />
    </ViewShot>,
  );
  expect(document.body.textContent).toBe('inside');
  expect(await shot.current?.capture()).toMatch(/^data:image\/gif/);
  await remove();
});

it('makes a carousel as high as its place, unless the app says how high', async () => {
  const Any = Carousel as React.ComponentType<Record<string, unknown>>;
  const { remove } = await draw(<Any style={{ height: 40 }} data={[1]} />);
  expect(mockProps).toHaveBeenCalledWith({
    data: [1],
    style: [{ height: '100%' }, { height: 40 }],
  });
  await remove();
});

it('has Android’s toolbar, below the status bar', () => {
  expect(getDefaultHeaderHeight({}, false, 24)).toBe(80);
});

it('reads a style as a phone does', () => {
  expect(toBrowser({ flex: 0 }).flex).toBe('0 0 auto');
  expect(toBrowser({ flex: 1 }).flex).not.toBe('0 0 auto');
  expect(toBrowser({ fontFamily: 'sans-serif-medium' }).fontFamily).toBe('Roboto');
  expect(toBrowser({ fontFamily: 'Lato' }, true).fontFamily).toBe('Lato');
});

describe('a stack of screens', () => {
  const told: string[] = [];
  const navigation = {
    emit: ({ type, target, data }: { type: string; target: string; data: object }) =>
      told.push(`${type} ${target} ${(data as { closing: boolean }).closing}`),
  };
  const stack = (...keys: string[]) => (
    <NativeStackView
      navigation={navigation}
      state={{ index: keys.length - 1, routes: keys.map((key) => ({ key })) }}
    />
  );
  const MOVED = 120;
  beforeEach(() => {
    told.length = 0;
  });

  it('says when a screen has moved in, and which one it went over', async () => {
    const { again, remove } = await draw(stack('home'));
    await soon(MOVED);
    expect(told).toEqual(['transitionStart home false', 'transitionEnd home false']);
    told.length = 0;
    await again(stack('home', 'send'));
    await soon(MOVED);
    expect(told).toEqual([
      'transitionStart home true',
      'transitionStart send false',
      'transitionEnd home true',
      'transitionEnd send false',
    ]);
    await remove();
  });

  it('says nothing of a screen that is gone, or that was never there', async () => {
    const { again, remove } = await draw(stack('home', 'send'));
    await soon(MOVED);
    told.length = 0;
    await again(stack('home'));
    await soon(MOVED);
    expect(told).toEqual(['transitionStart home false', 'transitionEnd home false']);
    await again(stack());
    await remove();
    expect(told.at(-1)).toBe('transitionStart  false');
  });
});
