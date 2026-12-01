# check=skip=InvalidDefaultArgInFrom
# The image integration jobs run in: the pinned catthehacker/ubuntu act image
# (packages/app-tooling/versions.json, integration.runnerImage) plus the test
# authority, in every place a tool a job runs looks for one
# (docs/decisions/0027-integration-tests-sealed-network.md). Built by
# scripts/integration/build-images.sh from a context holding this file and
# ca.pem.
ARG BASE
FROM ${BASE}

COPY ca.pem /etc/integration/ca.pem
COPY ca.pem /usr/local/share/ca-certificates/integration-test-authority.crt

# The system store: git, curl and act read it. Then a Java truststore import for
# every JDK in the image (none ships today; a JDK a later base adds is covered).
RUN update-ca-certificates \
 && for store in $(find / -xdev -path '*/lib/security/cacerts' -type f 2>/dev/null); do \
      keytool="${store%/lib/security/cacerts}/bin/keytool"; \
      [ -x "$keytool" ] || keytool="$(command -v keytool)" || continue; \
      "$keytool" -importcert -noprompt -alias integration-test-authority \
        -file /etc/integration/ca.pem -keystore "$store" -storepass changeit; \
    done

# The GitHub CLI, which GitHub's ubuntu runners ship and the base image lacks:
# the release at GH_VERSION (integration.gh) for this architecture, checked
# against the release's checksums file.
ARG GH_VERSION
RUN set -eu; \
    case "$(uname -m)" in aarch64 | arm64) arch=arm64 ;; x86_64) arch=amd64 ;; *) echo "no gh release for $(uname -m)" >&2; exit 1 ;; esac; \
    asset="gh_${GH_VERSION}_linux_${arch}.tar.gz"; \
    sums="gh_${GH_VERSION}_checksums.txt"; \
    base="https://github.com/cli/cli/releases/download/v${GH_VERSION}"; \
    cd /tmp; \
    curl -fsSL -o "$asset" "$base/$asset"; \
    curl -fsSL -o "$sums" "$base/$sums"; \
    grep " $asset\$" "$sums" | sha256sum -c -; \
    tar -xzf "$asset"; \
    install -m 0755 "gh_${GH_VERSION}_linux_${arch}/bin/gh" /usr/local/bin/gh; \
    rm -rf "$asset" "$sums" "gh_${GH_VERSION}_linux_${arch}"; \
    gh --version

# The shared libraries a Chrome needs, which GitHub's ubuntu runners have (they
# ship Chrome) and the base image lacks: puppeteer's chrome-headless-shell,
# which mermaid-cli renders with in the check-diagrams step, otherwise exits
# 127 (`ldd` names these as not found).
RUN apt-get update \
 && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
      libnspr4 libnss3 libatk1.0-0t64 libatspi2.0-0t64 libxcomposite1 \
      libxdamage1 libxfixes3 libxrandr2 libgbm1 libxkbcommon0 libasound2t64 \
 && rm -rf /var/lib/apt/lists/*

# Ruby RUBY_VERSION in the toolcache, as ruby/setup-ruby lays it out
# (Ruby/<version>/<arch> and its .complete marker), with Bundler
# BUNDLER_VERSION installed (integration.ruby and integration.bundler), and
# `gem install` made --conservative through GEMRC. act mounts one act-toolcache
# volume at /opt/hostedtoolcache in every job (Docker fills it from this image),
# and setup-ruby runs `gem install bundler -v X` in each, which removes and
# rewrites the gem's directory: two lane jobs at once once broke each other's
# `bundle` with a LoadError. With the Ruby here and the Bundler installed,
# setup-ruby downloads nothing and the install is a no-op.
ARG RUBY_VERSION
ARG BUNDLER_VERSION
RUN set -eu; \
    case "$(uname -m)" in aarch64 | arm64) arch=arm64 ;; x86_64) arch=x64 ;; *) echo "no Ruby build for $(uname -m)" >&2; exit 1 ;; esac; \
    . /etc/os-release; \
    parent="/opt/hostedtoolcache/Ruby/${RUBY_VERSION}"; \
    mkdir -p "$parent"; \
    curl -fsSL "https://github.com/ruby/ruby-builder/releases/download/ruby-${RUBY_VERSION}/ruby-${RUBY_VERSION}-ubuntu-${VERSION_ID}-${arch}.tar.gz" \
      | tar -xz -C "$parent"; \
    "$parent/$arch/bin/gem" install bundler -v "$BUNDLER_VERSION" --no-document; \
    touch "$parent/$arch.complete"; \
    printf 'install: --conservative\n' > /etc/integration/gemrc
ENV GEMRC=/etc/integration/gemrc

# Node reads neither the system store nor the bundle by default, and Python's
# requests (Semgrep's registry fetches) reads certifi's bundle unless
# REQUESTS_CA_BUNDLE names another.
ENV NODE_EXTRA_CA_CERTS=/etc/integration/ca.pem \
    SSL_CERT_FILE=/etc/ssl/certs/ca-certificates.crt \
    REQUESTS_CA_BUNDLE=/etc/ssl/certs/ca-certificates.crt
