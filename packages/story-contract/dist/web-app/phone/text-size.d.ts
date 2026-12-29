type Asked = {
    text?: string;
    fontSize?: number;
    fontFamily?: string;
    fontWeight?: string;
    width?: number;
    lineHeight?: number;
};
export declare const measure: ({ text, fontSize, fontFamily, fontWeight, width, lineHeight, }: Asked) => Promise<{
    width: number;
    height: number;
    lineCount: number;
}>;
export declare const flatHeights: ({ text, ...rest }: Omit<Asked, 'text'> & {
    text?: string[];
}) => Promise<number[]>;
declare const _default: {
    measure: typeof measure;
    flatHeights: typeof flatHeights;
};
export default _default;
