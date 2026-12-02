# Self-hosted OTA update server

A Docker Compose deployment of [xprem](https://github.com/mercuretechnologies/xprem)
(formerly expo-open-ota), the `expo-updates` server whose publish command-line
tool, `eoas`, the publish pipeline runs. It is only needed when OTA is turned
on: see [`docs/ota.md`](../../docs/ota.md) for the toggle, the channel model and
the publish flow.

The image is `ghcr.io/mercuretechnologies/xprem:v3.2.8`, pinned by the digest of
its multi-platform index (`docker buildx imagetools inspect`), and released
under the same tag as the `eoas` 3.2.8 that `packages/app-tooling/versions.json`
pins. Move the two together.

## Simple mode, and what it costs

This deployment runs the server in **simple mode** (upstream calls it stateless
mode): no database, one app, and a **real Expo account**. Simple mode is not
independent of Expo:

- **Every publish** is authenticated at `api.expo.dev`: the server resolves the
  publisher's token and its own `EXPO_ACCESS_TOKEN` to Expo usernames and accepts
  the publish only when they are the same user
  (`internal/providers/expo/expo.go:61-87`, upstream, at v3.2.8).
- **Manifest requests** map the channel to a branch through the same API
  (`expo.go:381-450`), behind a cache. When `api.expo.dev` is down and the cache
  has expired, installed apps get no update.
- So there is **one publish identity**, the Expo user. Per-environment publish
  tokens, where a leaked internal token cannot publish to production, are not
  possible here.

Database mode (Postgres, no Expo account, per-environment tokens) is planned and
not built; the plan, and what would trigger it, is
[ADR 0028](../../docs/decisions/0028-ota-simple-mode-now-database-mode-planned.md).

## Before the first run

1. An EAS project for the app on expo.dev. Its project id is `EXPO_APP_ID`.
2. The channels the pipeline publishes to (`internal`, `beta`, `production`)
   exist on that project, each mapped to the branch of the same name, because
   the server reads that mapping from Expo:
   `npx eas-cli channel:create internal`, and the same for the others.
3. An Expo personal access token of the account that owns the project, for the
   server (`EXPO_ACCESS_TOKEN`), and one for the publish pipeline's
   `OTA_PUBLISH_TOKEN` secret, of the same user. A robot token has no username,
   so the server refuses it (`expo.go:52-54`).
4. Your own code-signing key pair (`docs/ota.md`, "Generate your own
   code-signing key pair"). The template ships a placeholder certificate whose
   key was discarded; without your own pair every client rejects every manifest.

## Run it

```bash
cd deploy/ota
cp .env.example .env
$EDITOR .env          # base URL, JWT secret, app id, Expo token, key pair
docker compose up -d
docker compose ps     # healthy once /hc answers
docker compose logs -f ota
```

`.env` is gitignored here and holds the Expo token and the private key: keep it
in the same secret store as the release secrets, not only on the host. A
missing variable stops `docker compose` before anything starts, naming it.

| Variable | What | Server source (v3.2.8) |
| --- | --- | --- |
| `STORAGE_MODE` | `local`, set in `docker-compose.yml` | `config/config.go:18-20`, `:206` |
| `BASE_URL` | the public origin: the app's `EXPO_UPDATES_URL` without `/manifest` | `config/config.go:214` |
| `JWT_SECRET` | random; the server exits without it | `config/config.go:218-220` |
| `EXPO_APP_ID` | the EAS project id; selects simple mode's one app | `config/apps.go:137`, `:158-163` |
| `EXPO_ACCESS_TOKEN` | the Expo personal access token | `config/apps.go:171`, `:205-207` |
| `KEYS_STORAGE_TYPE` | `environment`, set in `docker-compose.yml` | `config/apps.go:173`, `:187` |
| `PUBLIC_EXPO_KEY_B64`, `PRIVATE_EXPO_KEY_B64` | the key pair, each PEM base64-encoded | `config/apps.go:190-191` |

With no `DB_URL` the server takes the simple-mode branch, and exits with
"Invalid apps config" when any of the app's variables is missing
(`internal/router/wire.go:219-222`).

## Reverse proxy and TLS

The container binds to `127.0.0.1` only. Terminate TLS in front of it (Caddy,
nginx, Traefik, a cloud load balancer) and forward to that loopback port:

```caddy
updates.example.com {
  reverse_proxy 127.0.0.1:3000
}
```

Two rules the client enforces, so the proxy must not break them:

- `BASE_URL` and the app's `EXPO_UPDATES_URL` (minus `/manifest`) must match
  byte for byte, scheme and any path prefix included. A redirect from `http` to
  `https`, or from a bare host to `www`, shows up as an update that silently
  never applies.
- The `expo-channel-name`, `expo-runtime-version` and `expo-app-id` request
  headers must reach the server. A proxy that strips unknown headers serves the
  wrong channel's manifest, or none.

## Storage

`STORAGE_MODE=local` keeps updates in the `ota-updates` named volume, mounted at
`/app/updates`, the server's default `LOCAL_BUCKET_BASE_PATH`
(`config/config.go:350`). It is a named volume rather than a host directory
because the server runs as uid 100 (`Dockerfile:43`), and a new named volume
takes the image directory's ownership. Nothing else is written with the
defaults.

The server also stores updates in S3 (`STORAGE_MODE=s3` with `S3_BUCKET_NAME`
and `AWS_REGION`, `config/config.go:97-107`), Google Cloud Storage or Azure;
add those variables to the `environment` block and `.env`, and drop the volume.

## Backup

Back up **both** halves, or a rollback is not possible:

1. The `ota-updates` volume (or the bucket). It holds every update an installed
   client can still be asked to download, including the one you would roll back
   *to*.
2. `.env`, above all `PRIVATE_EXPO_KEY_B64`. Losing the signing key means every
   installed app stops accepting updates until a new store build ships with a
   new certificate.

```bash
docker compose stop ota
docker cp "$(docker compose ps -aq ota):/app/updates" "ota-updates-$(date +%F)"
docker compose start ota
tar czf "ota-updates-$(date +%F).tar.gz" "ota-updates-$(date +%F)"
```

`docker cp` reads a stopped container, so no second image is needed.
