import { jsonAppMap } from '../../testing/index.mjs';
import { parseModule } from './ast.mjs';
import { buildAppMap, edgesOf, hostsOf } from './build.mjs';
import { importDistances, moduleGraph } from './modules.mjs';
import { readNavigation } from './navigators.mjs';
import { parseOverrides } from './overrides.mjs';
import { triggersOf } from './triggers.mjs';
export const NAVIGATION = 'app/navigation/root-navigator.tsx';
export const OUTPUT = 'user-stories/adapter/app-map.json';
export const OVERRIDES = 'user-stories/adapter/app-map.overrides.json';
const required = (read, file) => {
    const text = read(file);
    if (text === null)
        throw new Error(`${file} is missing`);
    return text;
};
/** The map the app's source and the overlay give, checked as the library reads it. */
export const generateAppMap = (read, string) => {
    const modules = moduleGraph(read);
    const navigation = readNavigation(parseModule(required(read, NAVIGATION)));
    const routes = new Set(navigation.screens.map((screen) => screen.route));
    const overrides = parseOverrides(JSON.parse(required(read, OVERRIDES)), { routes, string });
    const distances = new Map(navigation.screens.flatMap((screen) => {
        const file = screen.component === null ? null : modules.componentOf(NAVIGATION, screen.component);
        return file === null ? [] : [[screen.route, importDistances(modules, file)]];
    }));
    const edges = edgesOf(hostsOf(distances), (file) => triggersOf(modules.treeOf(file)));
    const map = buildAppMap({
        navigation,
        edges: edges.filter((edge) => routes.has(edge.route)),
        overrides,
        string,
    });
    jsonAppMap(map);
    return map;
};
export const renderAppMap = (map) => `${JSON.stringify(map, null, 2)}\n`;
/**
 * How many screens there are, how many have a path (for some kind of account, or any), and
 * how many of those the overlay gives.
 */
export const summary = (map, overridden) => {
    const navigable = jsonAppMap(map);
    const namespaces = [null, ...navigable.namespaces()];
    const reachable = map.screens.filter((screen) => namespaces.some((namespace) => navigable.navigate(screen.route, namespace).kind === 'route'));
    const fromOverlay = reachable.filter((screen) => overridden.has(screen.route)).length;
    return `${map.screens.length} screens: ${reachable.length} reachable, ${reachable.length - fromOverlay} derived from the source and ${fromOverlay} from the overrides`;
};
/** Writes the map, or under `--check` fails when the committed one differs; the exit code. */
export const runAppMap = (args, io, string) => {
    const unknown = args.find((arg) => arg !== '--check');
    if (unknown !== undefined) {
        io.err(`usage: main.mts [--check] (not ${unknown})`);
        return 2;
    }
    const map = generateAppMap(io.read, string);
    const text = renderAppMap(map);
    const overlay = JSON.parse(required(io.read, OVERRIDES));
    const overridden = new Set(Object.entries(overlay.screens ?? {}).flatMap(([route, item]) => (item.reach ? [route] : [])));
    if (!args.includes('--check')) {
        io.write(OUTPUT, text);
        io.out(`${OUTPUT}: ${summary(map, overridden)}`);
        return 0;
    }
    if (io.read(OUTPUT) === text) {
        io.out(`${OUTPUT} is up to date`);
        return 0;
    }
    io.err(`${OUTPUT} is not what the app's source gives: run node user-stories/adapter/app-map/main.mts`);
    return 1;
};
