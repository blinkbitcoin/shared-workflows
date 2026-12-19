# check=skip=InvalidDefaultArgInFrom
# The image act runs in: the Docker CLI (the pinned docker:cli image,
# packages/app-tooling/versions.json, integration.actImage), bash and git, the
# test authority in its system store (act clones every action over HTTPS from
# the fake github.com), and the act release binary at ACT_VERSION for this
# architecture, checked against the SHA-256 pinned in versions.json
# (docs/decisions/0027-integration-tests-sealed-network.md). Built by
# scripts/integration/build-images.sh from a context holding this file and
# ca.pem.
ARG BASE
FROM ${BASE}

ARG ACT_VERSION
ARG ACT_SHA256

RUN apk add --no-cache bash git curl ca-certificates

COPY ca.pem /usr/local/share/ca-certificates/integration-test-authority.crt
RUN update-ca-certificates

# The release asset is checked against ACT_SHA256, pinned in versions.json
# (integration.actSha256), never against a file from the release itself.
RUN set -eu; \
    [ -n "$ACT_SHA256" ] || { echo "ACT_SHA256 is empty" >&2; exit 1; }; \
    case "$(uname -m)" in aarch64 | arm64) arch=arm64 ;; x86_64) arch=x86_64 ;; *) echo "no act release for $(uname -m)" >&2; exit 1 ;; esac; \
    asset="act_Linux_${arch}.tar.gz"; \
    base="https://github.com/nektos/act/releases/download/v${ACT_VERSION}"; \
    cd /tmp; \
    curl -fsSL -o "$asset" "$base/$asset"; \
    echo "$ACT_SHA256  $asset" | sha256sum -c -; \
    tar -xzf "$asset" act; \
    install -m 0755 act /usr/local/bin/act; \
    rm -f "$asset" act; \
    act --version
