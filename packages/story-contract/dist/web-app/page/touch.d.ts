declare let began: Node | null;
declare const sameTouch: (at: Node) => boolean;
declare const TAP_SLOP = 10;
declare let down: {
    target: Element;
    x: number;
    y: number;
} | null;
declare const isBackdrop: (element: Element) => boolean;
