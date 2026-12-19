// The one Node global an app.config.ts reads; the fixture installs no @types/node.
declare var process: { env: Record<string, string | undefined> };
