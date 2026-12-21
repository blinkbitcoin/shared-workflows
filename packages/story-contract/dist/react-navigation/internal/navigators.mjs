// The app's navigators and the screens each declares, read from the module that defines
// them (app/navigation/root-navigator.tsx): `const X = create…Navigator()`, the component
// that renders `<X.Navigator>`, and every `<X.Screen name component options>`.
import { attributesOf, memberName, nodesOfType, propertiesOf, stringOf, translationKey, translationKeys, } from './ast.mjs';
const CREATE = /^create(\w*)Navigator$/;
const navigatorDecl = (declarator) => {
    const { id, init } = declarator;
    if (id.type !== 'Identifier' || init?.type !== 'CallExpression')
        return null;
    const callee = init.callee.type === 'Identifier' ? CREATE.exec(init.callee.name) : null;
    return callee === null ? null : [id.name, callee[0].includes('Tab') ? 'tabs' : 'stack'];
};
/** `const X = create…Navigator<…>()`: each navigator's name and kind. */
const declaredNavigators = (file) => nodesOfType(file, 'VariableDeclarator').flatMap((declarator) => {
    const decl = navigatorDecl(declarator);
    return decl === null ? [] : [decl];
});
/** Every named function or constant at the top of the module, with its body. */
const topLevel = (file) => file.program.body.flatMap((statement) => {
    const inner = statement.type === 'ExportNamedDeclaration' && statement.declaration
        ? statement.declaration
        : statement;
    if (inner.type === 'FunctionDeclaration' && inner.id)
        return [[inner.id.name, inner]];
    if (inner.type !== 'VariableDeclaration')
        return [];
    return inner.declarations.flatMap((declarator) => declarator.id.type === 'Identifier' ? [[declarator.id.name, declarator]] : []);
});
const elementsOf = (root, navigator, member) => nodesOfType(root, 'JSXOpeningElement').filter((element) => {
    const name = memberName(element);
    return name?.[0] === navigator && name[1] === member;
});
const isFunction = (node) => node?.type === 'ArrowFunctionExpression' || node?.type === 'FunctionExpression';
const returnedObject = (body) => {
    if (body.type === 'ObjectExpression')
        return body;
    const returned = nodesOfType(body, 'ReturnStatement')[0]?.argument;
    return returned?.type === 'ObjectExpression' ? returned : null;
};
/** The options object a screen gives, literal or returned by a function; null for any other. */
export const optionsObject = (node) => {
    if (node?.type === 'ObjectExpression')
        return node;
    return isFunction(node) ? returnedObject(node.body) : null;
};
const screenOf = (navigator, element) => {
    const attributes = attributesOf(element);
    const route = stringOf(attributes.get('name'));
    if (route === null)
        return null;
    const component = attributes.get('component');
    const options = optionsObject(attributes.get('options'));
    const fields = options === null ? new Map() : propertiesOf(options);
    const shown = fields.get('headerShown');
    const title = fields.get('title');
    return {
        route,
        navigator,
        component: component?.type === 'Identifier' ? component.name : null,
        titles: title === undefined ? [] : translationKeys(title),
        header: !(shown?.type === 'BooleanLiteral' && !shown.value),
        tabLabel: translationKey(fields.get('tabBarAccessibilityLabel')),
    };
};
const navigatorOf = (file, [name, kind], screens) => {
    const owner = topLevel(file).find(([, body]) => elementsOf(body, name, 'Navigator').length > 0);
    const [element] = owner === undefined ? [] : elementsOf(owner[1], name, 'Navigator');
    const initial = element === undefined ? null : stringOf(attributesOf(element).get('initialRouteName'));
    return {
        name,
        kind,
        component: owner?.[0] ?? null,
        initial: initial ?? screens.find((screen) => screen.navigator === name)?.route ?? null,
    };
};
/** The navigators the module declares and their screens, in source order. */
export const readNavigation = (file) => {
    const declared = declaredNavigators(file);
    const names = new Set(declared.map(([name]) => name));
    const screens = nodesOfType(file, 'JSXOpeningElement').flatMap((element) => {
        const name = memberName(element);
        if (name === null || name[1] !== 'Screen' || !names.has(name[0]))
            return [];
        return screenOf(name[0], element) ?? [];
    });
    return { navigators: declared.map((item) => navigatorOf(file, item, screens)), screens };
};
