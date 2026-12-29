import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
// react-native-maps in a page: no tiles (no outside host is reached), but a real projection, so
// pins, clusters and labels land where a map of this region would put them.
import * as React from 'react';
import { View } from 'react-native-web';
import { phone } from '../phone/phone.js';
const y = (lat) => Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
const lat = (v) => (Math.atan(Math.exp(v)) * 360) / Math.PI - 90;
const Here = React.createContext(null);
/** The region a map of this shape shows: at least what was asked, the other way made longer. */
const fitted = (r, w, h) => {
    const span = y(r.latitude + r.latitudeDelta / 2) - y(r.latitude - r.latitudeDelta / 2);
    const perPoint = Math.max((r.longitudeDelta * Math.PI) / 180 / w, span / h);
    const mid = y(r.latitude);
    return {
        latitude: r.latitude,
        longitude: r.longitude,
        longitudeDelta: (perPoint * w * 180) / Math.PI,
        latitudeDelta: lat(mid + (perPoint * h) / 2) - lat(mid - (perPoint * h) / 2),
    };
};
const placeOf = ({ latitude, longitude }) => ({ latitude, longitude });
/** How wide Google draws the whole world at zoom 0, which each zoom doubles. */
const WORLD = 256;
const WHOLE_WORLD = { center: { latitude: 0, longitude: 0 }, zoom: 1 };
/** The region a camera shows on a map this wide: `fitted` makes it as high as the map. */
const seenBy = ({ center, zoom }, width) => ({
    ...placeOf(center),
    latitudeDelta: 0,
    longitudeDelta: (360 * width) / (WORLD * 2 ** zoom),
});
/** Whether two regions are one, but for what is lost in working them out. */
const isSame = (a, b) => ['latitude', 'longitude', 'latitudeDelta', 'longitudeDelta'].every((key) => Math.abs(a[key] - b[key]) < 1e-9);
const MapView = React.forwardRef(function MapView({ children, style, onLayout, initialRegion, region, initialCamera, camera, onRegionChange, onRegionChangeComplete, showsUserLocation, onMapReady, testID, }, ref) {
    const [shown, setShown] = React.useState(null);
    const now = React.useRef(null);
    const go = (to, width, height) => {
        const next = { region: fitted(to, width, height), width, height };
        now.current = next;
        setShown(next);
        onRegionChange?.(next.region, {});
        onRegionChangeComplete?.(next.region, {});
    };
    const first = (width) => region ?? initialRegion ?? seenBy({ ...WHOLE_WORLD, ...initialCamera, ...camera }, width);
    React.useEffect(() => {
        const at = now.current;
        if (region && at && !isSame(region, at.region))
            go(region, at.width, at.height);
        // Another place is a move; a new object that says the same is not.
        // oxlint-disable-next-line react-hooks/exhaustive-deps
    }, [region?.latitude, region?.longitude, region?.latitudeDelta, region?.longitudeDelta]);
    React.useImperativeHandle(ref, () => ({
        animateToRegion: (r) => now.current && go(r, now.current.width, now.current.height),
        animateCamera: ({ center, zoom }) => {
            const at = now.current;
            if (at === null)
                return;
            const to = zoom === undefined ? at.region : seenBy({ center: at.region, zoom }, at.width);
            go({ ...to, ...(center && placeOf(center)) }, at.width, at.height);
        },
        getMapBoundaries: async () => {
            const { latitude, longitude, latitudeDelta, longitudeDelta } = now.current.region;
            const corner = (way) => ({
                latitude: latitude + (way * latitudeDelta) / 2,
                longitude: longitude + (way * longitudeDelta) / 2,
            });
            return { northEast: corner(1), southWest: corner(-1) };
        },
    }));
    const project = (c) => {
        const { region: r, width: w, height: h } = shown;
        const top = y(r.latitude + r.latitudeDelta / 2);
        const bottom = y(r.latitude - r.latitudeDelta / 2);
        return {
            x: ((c.longitude - r.longitude) / r.longitudeDelta + 0.5) * w,
            y: ((top - y(c.latitude)) / (top - bottom)) * h,
        };
    };
    const me = shown && project(phone.location);
    return (_jsxs(View, { testID: testID, style: [style, { backgroundColor: '#e8e6e1', overflow: 'hidden' }], onLayout: (e) => {
            onLayout?.(e);
            const { width, height } = e.nativeEvent.layout;
            if (width && height) {
                go(now.current?.region ?? first(width), width, height);
                onMapReady?.();
            }
        }, children: [_jsx(View, { style: {
                    position: 'absolute',
                    inset: 0,
                    backgroundImage: 'linear-gradient(#dcd9d2 1px,transparent 1px),linear-gradient(90deg,#dcd9d2 1px,transparent 1px)',
                    backgroundSize: '48px 48px',
                }, dataSet: { placeholder: 'map-tiles' } }), shown && (_jsxs(Here.Provider, { value: project, children: [children, showsUserLocation && me && (_jsx(View, { dataSet: { placeholder: 'here' }, style: {
                            position: 'absolute',
                            left: me.x - 9,
                            top: me.y - 9,
                            width: 18,
                            height: 18,
                            borderRadius: 9,
                            backgroundColor: '#4285f4',
                            borderWidth: 2,
                            borderColor: '#fff',
                        } }))] }))] }));
});
export const Marker = React.forwardRef(function Marker({ coordinate, anchor = { x: 0.5, y: 1 }, children, onPress, testID, accessibilityLabel, }, ref) {
    const project = React.useContext(Here);
    React.useImperativeHandle(ref, () => ({
        redraw: () => { },
        showCallout: () => { },
        hideCallout: () => { },
    }));
    if (!project)
        return null;
    const at = project(coordinate);
    return (_jsx(View, { testID: testID, accessibilityLabel: accessibilityLabel, onClick: onPress, style: {
            position: 'absolute',
            left: at.x,
            top: at.y,
            transform: `translate(${-anchor.x * 100}%, ${-anchor.y * 100}%)`,
            cursor: 'pointer',
        }, children: children }));
});
export const PROVIDER_GOOGLE = 'google';
export default MapView;
