import type { ReactNode } from 'react';
type Point = {
    x: number;
    y: number;
};
type Props = {
    colors: string[];
    locations?: number[];
    start?: Point;
    end?: Point;
    style?: unknown;
    children?: ReactNode;
};
export declare const LinearGradient: (props: Props) => import("react").JSX.Element;
export default LinearGradient;
