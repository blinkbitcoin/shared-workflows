import * as React from 'react';
type Place = {
    latitude: number;
    longitude: number;
};
type Region = Place & {
    latitudeDelta: number;
    longitudeDelta: number;
};
type Camera = {
    center?: Place;
    zoom?: number;
};
type LayoutEvent = {
    nativeEvent: {
        layout: {
            width: number;
            height: number;
        };
    };
};
type MapProps = {
    children?: React.ReactNode;
    style?: unknown;
    testID?: string;
    /** Where the map begins, or where it is for as long as the app says so. */
    initialRegion?: Region;
    region?: Region;
    initialCamera?: Camera;
    camera?: Camera;
    showsUserLocation?: boolean;
    onLayout?: (event: LayoutEvent) => void;
    onRegionChange?: (region: Region, details: object) => void;
    onRegionChangeComplete?: (region: Region, details: object) => void;
    onMapReady?: () => void;
};
type MarkerProps = {
    children?: React.ReactNode;
    coordinate: Place;
    anchor?: {
        x: number;
        y: number;
    };
    onPress?: () => void;
    testID?: string;
    accessibilityLabel?: string;
};
declare const MapView: React.ForwardRefExoticComponent<MapProps & React.RefAttributes<object>>;
export declare const Marker: React.ForwardRefExoticComponent<MarkerProps & React.RefAttributes<object>>;
export declare const PROVIDER_GOOGLE = "google";
export default MapView;
