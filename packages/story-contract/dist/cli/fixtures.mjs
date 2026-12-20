import { startFixtureServer } from '../adapters/http-fixture-server.mjs';
import { startCoverageCollector } from '../app/collect-coverage.mjs';
import { coverageStore } from '../app/coverage-store.mjs';
import { fixtureHandlersOf, parseFixtureRequest, runFixture } from '../app/run-fixture.mjs';
import { fail } from '../domain/errors.mjs';
import { configOf, loadDefault } from './config.mjs';
/** With --coverage, the routes the app and the story markers send to; none otherwise. */
const coverageRoutes = async (args, contract, runtime) => {
    if (!args.coverage)
        return {};
    const coverage = contract.coverage ??
        fail('config', 'fixtures --coverage needs contract.coverage: what coverage counts');
    const store = coverageStore(runtime.fs, coverage.raw);
    const collector = await startCoverageCollector(store, runtime.logger, runtime.wait);
    runtime.logger.info(`fixtures: collecting coverage into ${coverage.raw}`);
    return { '/coverage': collector.coverage, '/story': collector.story };
};
/** Serves the consumer's fixtures until the process is asked to stop. */
export const fixturesCommand = async (args, runtime) => {
    const { contract } = await configOf(args, runtime);
    const file = contract?.fixtures;
    if (contract === null || file === null || file === undefined)
        return fail('config', 'fixtures needs contract.fixtures: the module that exports the fixtures');
    const handlers = fixtureHandlersOf(file, await loadDefault(runtime, file));
    const fixture = (body) => {
        const request = parseFixtureRequest(body);
        runtime.logger.info(`fixture ${request.name} ${JSON.stringify(request.params)}`);
        return runFixture(handlers, request);
    };
    const routes = { '/fixture': fixture, ...(await coverageRoutes(args, contract, runtime)) };
    const server = await startFixtureServer(routes, runtime.logger, args.port);
    runtime.logger.info(`fixtures: ${Object.keys(handlers).join(', ')} on ${server.url}`);
    await runtime.untilStopped();
    await server.close();
    runtime.logger.info('fixtures: stopped');
};
