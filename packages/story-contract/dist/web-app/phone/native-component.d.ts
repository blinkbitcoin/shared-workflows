import * as React from 'react';
type Props = {
    children?: React.ReactNode;
    style?: unknown;
    testID?: string;
};
export declare const requireNativeComponent: (name: string) => React.ForwardRefExoticComponent<Props & React.RefAttributes<unknown>>;
export declare const codegenNativeComponent: typeof requireNativeComponent;
export declare const codegenNativeCommands: ({ supportedCommands }: {
    supportedCommands: string[];
}) => {
    [k: string]: () => void;
};
export default requireNativeComponent;
