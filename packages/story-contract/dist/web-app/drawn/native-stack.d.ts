import * as React from 'react';
type Props = {
    state: {
        index: number;
        routes: {
            key: string;
        }[];
    };
    navigation: {
        emit: (event: {
            type: string;
            target: string;
            data: object;
        }) => void;
    };
};
export declare const NativeStackView: (props: Props) => React.JSX.Element;
export {};
