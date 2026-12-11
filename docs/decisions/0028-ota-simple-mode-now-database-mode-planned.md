# 0028. Self-hosted OTA: simple mode now, database mode planned

- **Status:** Accepted
- **Date:** 2026-12-02

## Context

The reference OTA server in [`deploy/ota/`](../../deploy/ota/README.md) is
[xprem](https://github.com/mercuretechnologies/xprem), formerly expo-open-ota.
Its server and its publish tool, `eoas`, are released together under one tag;
the family pins `eoas` 3.2.8, so the server is `v3.2.8`. The deployment that
shipped before this record was written offline from a spec: an image that no
longer exists (`ghcr.io/expo-open-ota/expo-open-ota`), invented `EOO_*`
variables, a `/health` probe the server does not serve, and a volume it never
wrote to. It could not have started.

The server has two modes, chosen by one variable. Citations are files in the
xprem repository at `v3.2.8`.

- **Simple mode** (upstream: stateless, or flat-environment, mode). No `DB_URL`,
  so `internal/router/wire.go:219-222` loads one app from the environment:
  `EXPO_APP_ID`, `EXPO_ACCESS_TOKEN` and the signing keys
  (`config/apps.go:136-141`, `:168-198`), and exits on any missing one. It is
  not independent of Expo:
  - every publish is authenticated at `https://api.expo.dev/graphql`
    (`internal/providers/expo/expo.go:120`): the caller's token and the server's
    own `EXPO_ACCESS_TOKEN` must resolve to the same Expo username
    (`expo.go:61-87`), and a robot token, having no username, is refused
    (`expo.go:52-54`);
  - every manifest request maps the channel to a branch through the same API,
    behind a cache (`expo.go:381-450`), so the app needs an EAS project and its
    channels created there.

  It follows that simple mode has one publish identity, the Expo user, and
  cannot give a publish token per environment.
- **Database mode** (upstream: control plane). `DB_URL` set: the server checks
  a master key that seals the per-app signing keys in Postgres
  (`config/config.go:82-90`, `DB_KEYS_MASTER_KEY_B64` or an AWS Secrets Manager
  id), connects, and runs its embedded migrations on every boot
  (`wire.go:144-160`; `internal/database/postgres/migrations.go:35-57`, goose,
  under an advisory lock). Apps and their publish tokens live in the database
  and are managed through the dashboard; `eoas` sends such a token as
  `EOO_TOKEN` (`eoas` 3.2.8, `dist/lib/auth.js`). No Expo account is involved.

`docs/ota.md` promised the per-environment tokens ("a leaked internal token
cannot publish to production") that only database mode can give.

## Decision

The user's ruling: "assume Expo account for now, but document plan for database
mode."

- `deploy/ota/` deploys simple mode only: the `v3.2.8` image by digest, the
  server's own variable names each cited to its source line, the health check
  on `/hc` (`internal/router/routes_infra.go:21`), one named volume at
  `/app/updates`, and the secrets in a gitignored `.env`, with an
  `.env.example` of placeholders. `test/deploy-ota.bats` holds the file to it.
- `docs/ota.md` says what simple mode needs (an Expo account, an EAS project,
  its channels) and costs (`api.expo.dev` on every publish and update check;
  one publish identity), and no longer promises per-environment tokens.
- The publish pipeline stays as it is: `OTA_PUBLISH_TOKEN` is exported as
  `EXPO_TOKEN`, the name `eoas` reads for a server that authenticates through
  Expo.
- Database mode is planned below and not built.

## Consequences

- An app that turns OTA on needs an Expo account and an EAS project, and its
  channels created there. Being self-hosted does not take Expo out of the path.
- When `api.expo.dev` is down, publishing stops, and once the server's cache
  expires installed apps get no update. Store builds are unaffected.
- `OTA_PUBLISH_TOKEN` must be a personal access token of the same Expo user as
  the server's token. GitHub Environments still gate who may run each publish,
  but any environment's token can publish to any channel; a leaked internal
  token is a production token.
- The server's database, dashboard and per-app configuration are unused, so
  there is nothing to migrate or back up beyond the updates volume and `.env`.
- Moving to database mode later is upgrade-in-place: the server's own
  migration carries simple mode's app over, keyed by the same `EXPO_APP_ID`
  (`config/apps.go:146-154`;
  `internal/database/postgres/migrations/20260613110419_migrate_infra_to_db.go`).

## The plan for database mode

**What triggers the switch**, any one of:

- a leaked or shared publish token has to be contained to one environment, or a
  security review asks for per-environment credentials;
- an outage of `api.expo.dev` blocks a hotfix, or Expo's terms, pricing or API
  change in a way that breaks the server's GraphQL calls;
- more than one app has to be served from one server (simple mode serves one);
- the organisation decides not to hold an Expo account for apps that are
  otherwise self-hosted.

**The work**, in one change set:

1. **A Postgres service** in `deploy/ota/docker-compose.yml`: the official
   `postgres` image pinned by tag and digest (never `latest`, unlike upstream's
   development compose file), a named data volume, a health check with
   `pg_isready`, no published port, and `depends_on: condition:
   service_healthy` on the server. The server gains `DB_URL` and
   `DB_KEYS_MASTER_KEY_B64` (`openssl rand -base64 32`), both from `.env`; the
   Postgres password too. ClickHouse, which only feeds the server's device
   telemetry, stays out, with `DISABLE_DEVICE_TELEMETRY=true`.
2. **Migrations** need no step of ours: the server runs them on boot under an
   advisory lock (`migrations.go:23-57`). The first boot with `DB_URL` set and
   the simple-mode variables still present carries the app over; after that,
   `EXPO_ACCESS_TOKEN` and the key variables are removed from the deployment.
3. **Seeding the per-environment tokens.** One publish token per GitHub
   Environment (`internal`, `beta`, `production`), each created through the
   dashboard or its API and limited to its channel where the server allows it.
   A small script under `deploy/ota/` (with its own bats test, against a fake of
   the dashboard API) creates them idempotently and prints each once, to be
   stored as that environment's `OTA_PUBLISH_TOKEN`. The tokens never touch
   the repository.
4. **The publish pipeline.** `OTA_PUBLISH_TOKEN` keeps its name, so no caller
   changes; `scripts/ota/publish.sh` exports it as `EOO_TOKEN` instead of
   `EXPO_TOKEN`, selected by a new `ota-server-mode` input (`simple` by default)
   so both modes work during the move. That input gets its row in
   `docs/consumer-guide.md` and `test/consumer-contract.bats` in the same
   change. `EXPO_APP_ID` keeps its meaning: the app's row key in the database,
   which the migration keeps equal to the EAS project id, or for a new app any
   id the server accepts (`config/apps.go:214-253`). A fresh database-mode
   server requires the `expo-app-id` header (`config/apps.go:143-163`), which
   the template and `smoke.sh` already send.
5. **Backups.** Postgres joins the updates volume and `.env`: a nightly
   `pg_dump` from the running container, kept with the volume's backup, and a
   restore rehearsed once. `DB_KEYS_MASTER_KEY_B64` is backed up in the secret
   store with the release secrets: losing it makes the sealed signing keys in
   the database unreadable.
6. **Docs.** `deploy/ota/README.md` gets the database-mode variables, the token
   script and the backup; `docs/ota.md` drops the Expo account from the
   requirements, restores per-environment tokens with the `EOO_TOKEN` mapping,
   and moves simple mode to a "without a database" note; this record is
   superseded by a new one.
7. **Tests.** `test/deploy-ota.bats` holds the Postgres image to a digest pin,
   `DB_URL` and the master key to `.env` interpolations, and the server's
   `depends_on` to the database's health.
8. **The integration harness.** Its OTA fake
   (`scripts/integration/fake-ota.mjs`) checks one bearer token today, which
   stands in for either mode. It would take one token per channel and answer
   401 to a token used on another channel's branch, and the publish scenario
   would assert that the token sent was the environment's, as `EOO_TOKEN`. The
   real server stays out of the harness in both modes: simple mode needs
   `api.expo.dev`, database mode a seeded Postgres.
