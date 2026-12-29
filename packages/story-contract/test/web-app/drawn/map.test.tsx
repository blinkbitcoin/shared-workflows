import * as React from 'react';
import { act } from 'react';
import type MapView from '../../../src/web-app/drawn/map.tsx';
import type { Marker as MapMarker } from '../../../src/web-app/drawn/map.tsx';
import { storyPhone } from '../../../src/web-app/phone/phone.ts';
import { draw, drawn, soon } from '../page.ts';

/** jsdom lays nothing out: a map is as large as it is told here, when it is told. */
let size = { width: 400, height: 800 };
let layOut: () => Promise<void>;
class Sizes {
  static seen = new Set<Element>();
  constructor(tell: (entries: { target: Element }[]) => void) {
    layOut = () =>
      act(async () => {
        tell([...Sizes.seen].map((target) => ({ target })));
        await soon();
      });
  }
  observe = (element: Element) => void Sizes.seen.add(element);
  unobserve = (element: Element) => void Sizes.seen.delete(element);
}
let AMap: typeof MapView;
let Marker: typeof MapMarker;
beforeAll(() => {
  Object.assign(window, { ResizeObserver: Sizes });
  jest.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(() => size.width);
  jest.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(() => size.height);
  jest
    .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
    .mockImplementation(() => ({ x: 0, y: 0, left: 0, top: 0, ...size }) as DOMRect);
  ({ default: AMap, Marker } = require('../../../src/web-app/drawn/map.tsx'));
});
afterEach(() => {
  size = { width: 400, height: 800 };
});

const REGION = { latitude: 13.5, longitude: -89.4, latitudeDelta: 0.02, longitudeDelta: 0.02 };
type Region = typeof REGION;
type Point = { latitude: number; longitude: number };
type Handle = {
  animateToRegion: (region: Region) => void;
  animateCamera: (camera: { center?: Point; zoom?: number }) => void;
  getMapBoundaries: () => Promise<{ northEast: Point; southWest: Point }>;
};
const at = (id: string) => {
  const { left, top } = drawn(id).style;
  return [Number.parseFloat(left), Number.parseFloat(top)].map(Math.round);
};

it('puts a pin where a map of its region would, and moves it with the region', async () => {
  const map = React.createRef<Handle>();
  const pin = React.createRef<Record<string, () => void>>();
  const [ready, pressed, laid] = [jest.fn(), jest.fn(), jest.fn()];
  const regions: Region[] = [];
  const { remove } = await draw(
    <AMap
      ref={map as React.Ref<object>}
      testID="map"
      initialRegion={REGION}
      showsUserLocation
      onLayout={laid}
      onMapReady={ready}
      onRegionChange={(region) => regions.push(region)}
      onRegionChangeComplete={(region) => regions.push(region)}
    >
      <Marker
        ref={pin as React.Ref<object>}
        testID="middle"
        coordinate={REGION}
        onPress={pressed}
      />
      <Marker
        testID="east"
        anchor={{ x: 0, y: 0 }}
        coordinate={{ latitude: 13.5, longitude: -89.39 }}
      />
    </AMap>,
  );
  map.current?.animateToRegion(REGION);
  map.current?.animateCamera({});
  expect([document.querySelector('[data-testid="middle"]'), regions]).toEqual([null, []]);

  await layOut();
  expect([ready.mock.calls.length, laid.mock.calls.length]).toEqual([1, 1]);
  expect([at('middle'), at('east')]).toEqual([
    [200, 400],
    [400, 400],
  ]);
  expect(drawn('middle').style.transform).toBe('translate(-50%, -100%)');
  // Twice as high as it is wide, so it shows twice as far north and south as was asked.
  expect(regions[0]?.longitudeDelta).toBeCloseTo(0.02);
  expect(regions[0]?.latitudeDelta).toBeCloseTo(0.0389, 3);

  await act(async () => drawn('middle').click());
  expect(pressed).toHaveBeenCalledTimes(1);
  await act(async () => map.current?.animateToRegion({ ...REGION, longitude: -89.392 }));
  expect([at('middle'), at('east')]).toEqual([
    [40, 400],
    [240, 400],
  ]);
  await layOut();
  expect(at('east')).toEqual([240, 400]);

  await act(async () => map.current?.animateCamera({ center: REGION }));
  expect(at('middle')).toEqual([200, 400]);
  const shown = await map.current?.getMapBoundaries();
  expect(shown?.northEast.longitude).toBeCloseTo(-89.39);
  expect(shown?.southWest.longitude).toBeCloseTo(-89.41);
  expect((shown?.northEast.latitude ?? 0) > (shown?.southWest.latitude ?? 0)).toBe(true);
  // At this zoom the world is 2^15 * 256 wide, and the map 400 of that.
  await act(async () => map.current?.animateCamera({ zoom: 15 }));
  expect(regions.at(-1)?.longitudeDelta).toBeCloseTo((360 * 400) / (256 * 2 ** 15), 9);
  expect(at('middle')).toEqual([200, 400]);
  for (const call of ['redraw', 'showCallout', 'hideCallout']) pin.current?.[call]?.();
  await remove();
});

it('shows nothing before it has a size', async () => {
  size = { width: 0, height: 0 };
  const unsized = await draw(
    <AMap initialRegion={REGION}>
      <Marker testID="pin" coordinate={REGION} />
    </AMap>,
  );
  await layOut();
  expect(document.querySelector('[data-testid="pin"]')).toBeNull();
  await unsized.remove();
});

it('goes where the app says, for as long as it says so', async () => {
  const told = jest.fn();
  const map = (region: Region) => (
    <AMap region={region} onRegionChangeComplete={told}>
      <Marker testID="pin" coordinate={REGION} />
    </AMap>
  );
  const { again, remove } = await draw(map(REGION));
  await layOut();
  expect(at('pin')).toEqual([200, 400]);
  await again(map({ ...REGION, longitude: -89.395 }));
  expect(at('pin')).toEqual([100, 400]);
  expect(told).toHaveBeenCalledTimes(2);
  // An app that gives the map what the map has just told it asks for nothing new.
  await again(map(told.mock.calls[1]?.[0]));
  expect(told).toHaveBeenCalledTimes(2);
  await remove();
});

it('is ready without a region: by a camera, or with the whole world on show', async () => {
  const ready = jest.fn();
  const pin = <Marker testID="pin" coordinate={REGION} />;
  const byCamera = await draw(
    <AMap initialCamera={{ center: REGION, zoom: 14 }} onMapReady={ready}>
      {pin}
    </AMap>,
  );
  await layOut();
  expect(at('pin')).toEqual([200, 400]);
  await byCamera.remove();
  const anywhere = await draw(<AMap onMapReady={ready}>{pin}</AMap>);
  await layOut();
  expect(ready).toHaveBeenCalledTimes(2);
  expect(drawn('pin')).toBeDefined();
  await anywhere.remove();
});

it('marks where the phone is, not where the map began', async () => {
  storyPhone.setLocation?.({ latitude: 13.5, longitude: -89.395 });
  const { remove } = await draw(
    <AMap initialRegion={REGION} showsUserLocation testID="map">
      {null}
    </AMap>,
  );
  await layOut();
  const mark = drawn('map').querySelector<HTMLElement>('[data-placeholder="here"]');
  // Half of its own 18 to the left of the middle of the place.
  expect(Number.parseFloat(mark?.style.left ?? '')).toBeCloseTo(291);
  await remove();
});

it('needs nobody to listen, and a pin needs a map', async () => {
  const quiet = await draw(
    <AMap initialRegion={REGION}>
      <Marker testID="pin" coordinate={REGION} accessibilityLabel="Café" />
    </AMap>,
  );
  await layOut();
  expect(drawn('pin').getAttribute('aria-label')).toBe('Café');
  await quiet.remove();
  const alone = await draw(<Marker testID="alone" coordinate={REGION} />);
  expect(document.querySelector('[data-testid="alone"]')).toBeNull();
  await alone.remove();
});
