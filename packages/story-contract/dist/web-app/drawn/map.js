import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
// react-native-maps in a page: no tiles (no outside host is reached), but a real projection, so
// pins, clusters and labels land where a map of this region would put them.
import * as React from 'react';
import { View } from 'react-native-web';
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
const MapView = React.forwardRef(function MapView({ children, style, onLayout, initialRegion, onRegionChange, onRegionChangeComplete, showsUserLocation, onMapReady, testID, }, ref) {
    const [shown, setShown] = React.useState(null);
    const now = React.useRef(null);
    const go = (region, width, height) => {
        const next = { region: fitted(region, width, height), width, height };
        now.current = next;
        setShown(next);
        onRegionChange?.(next.region, {});
        onRegionChangeComplete?.(next.region, {});
    };
    React.useImperativeHandle(ref, () => ({
        animateToRegion: (r) => now.current && go(r, now.current.width, now.current.height),
        animateCamera: () => { },
        getMapBoundaries: async () => ({}),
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
    const me = shown && initialRegion ? project(initialRegion) : null;
    return (_jsxs(View, { testID: testID, style: [style, { backgroundColor: '#e8e6e1', overflow: 'hidden' }], onLayout: (e) => {
            onLayout?.(e);
            const { width, height } = e.nativeEvent.layout;
            if (width && height && initialRegion) {
                go(now.current?.region ?? initialRegion, width, height);
                onMapReady?.();
            }
        }, children: [_jsx(View, { style: {
                    position: 'absolute',
                    inset: 0,
                    backgroundImage: 'linear-gradient(#dcd9d2 1px,transparent 1px),linear-gradient(90deg,#dcd9d2 1px,transparent 1px)',
                    backgroundSize: '48px 48px',
                }, dataSet: { placeholder: 'map-tiles' } }), shown && (_jsxs(Here.Provider, { value: project, children: [children, showsUserLocation && me && (_jsx(View, { style: {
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
