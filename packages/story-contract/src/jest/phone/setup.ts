// Puts the virtual phone under the app. Registered once per test file, before the app's own
// setup file for stories, which may add to it.
// oxlint-disable-next-line import/no-unassigned-import -- loaded for what it does, before the next
import './stand-ins';
import { noteFilesRun } from '../files-run';
import { installNetwork, installRejections, installTimers } from './system';

noteFilesRun();
installNetwork();
installTimers();
// A promise the app leaves rejected is the phone's to report, while this file's stories run.
afterAll(installRejections());

// A story waits for the app as a person does; its own limit is far above any one wait.
jest.setTimeout(Number(process.env.STORY_TEST_TIMEOUT_MS ?? 240000));

// A story waits for the app as a person does, by looking again; nothing is wrapped in act.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
