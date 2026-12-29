import type { ReactNode } from 'react';
type Props = {
    blurAmount?: number;
    style?: unknown;
    children?: ReactNode;
};
export declare const BlurView: ({ blurAmount, style, children }: Props) => import("react").JSX.Element;
export declare const VibrancyView: typeof BlurView;
export {};
