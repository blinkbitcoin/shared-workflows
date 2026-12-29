import * as React from 'react';
type Region = {
    latitude: number;
    longitude: number;
    latitudeDelta: number;
    longitudeDelta: number;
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
    initialRegion?: Region;
    showsUserLocation?: boolean;
    onLayout?: (event: LayoutEvent) => void;
    onRegionChange?: (region: Region, details: object) => void;
    onRegionChangeComplete?: (region: Region, details: object) => void;
    onMapReady?: () => void;
};
type Place = {
    latitude: number;
    longitude: number;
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
