// Notes which of the app's files a story runs: the first time any function of a file is called,
// the file is added to the set the story's phone keeps (globalThis.__storyFilesRun). Loading a
// file is not running it: an app loads all of its screens when it starts.
const path = require('node:path');

/** Whether a function is what `jest.mock` makes a module of: Jest lets it name nothing outside. */
const isMock = (fn) =>
  fn.findParent((up) => up.isCallExpression() && up.get('callee').matchesPattern('jest.mock')) !==
  null;

module.exports = ({ types: t, template }) => ({
  name: 'files-run',
  visitor: {
    Program: {
      // On the way in, when a file has its own functions only: other plugins add some that run
      // as the file loads (how Babel imports a module, how TypeScript builds an enum).
      enter(program, { file, opts }) {
        const name = path.relative(opts.root, file.opts.filename).split(path.sep).join('/');
        if (name.startsWith('..') || name.split('/').includes('node_modules')) return;
        const mark = template.statement(
          'globalThis.__storyFilesRun && globalThis.__storyFilesRun.add(NAME);',
        );
        program.traverse({
          Function(fn) {
            if (isMock(fn)) return;
            // An arrow that is one expression gets a body to put the note in.
            fn.ensureBlock();
            fn.get('body').unshiftContainer('body', mark({ NAME: t.stringLiteral(name) }));
          },
        });
      },
    },
  },
});
