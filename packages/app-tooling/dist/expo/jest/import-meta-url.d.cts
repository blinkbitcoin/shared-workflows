export = importMetaUrl;
declare function importMetaUrl({ types }: {
    types: any;
}): {
    name: string;
    visitor: {
        MemberExpression(path: any, state: any): void;
    };
};
