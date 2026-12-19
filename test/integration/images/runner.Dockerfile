# check=skip=InvalidDefaultArgInFrom
# The image integration jobs run in: the pinned catthehacker/ubuntu act image
# (packages/app-tooling/versions.json: integration.runnerImage, Ubuntu 26.04;
# integration.runnerImageAmd64, Ubuntu 24.04, for a linux/amd64 runner built on
# an arm64 host, where Rosetta lacks the openat2 26.04's tar needs), given as
# BASE by build-images.sh, plus the test
# authority, in every place a tool a job runs looks for one
# (docs/decisions/0027-integration-tests-sealed-network.md). Built by
# scripts/integration/build-images.sh from a context holding this file and
# ca.pem.
ARG BASE
FROM ${BASE}

COPY ca.pem /etc/integration/ca.pem
COPY ca.pem /usr/local/share/ca-certificates/integration-test-authority.crt

# The system store: git, curl and act read it.
RUN update-ca-certificates

# Java reads neither the system store nor any variable naming a PEM file, and a
# job's JDK arrives at job time (mise's java, actions/setup-java) with a cacerts
# of its own that nothing done to this image reaches. So the image carries one
# PKCS12 truststore: the system authorities, the test one among them, under
# /etc/integration/java-truststore.p12, and JAVA_TOOL_OPTIONS below points every
# JVM at it. Each JVM reads that variable itself and passes it to the processes
# it starts, so Gradle's wrapper, client and daemon and the Kotlin daemon all
# trust the authority, whichever JDK runs them. keytool comes from a JRE
# installed for this step only: the packages it added are purged after, so the
# image keeps no java of its own on PATH. The last keytool -list fails the build
# when the store lacks the authority.
RUN set -eu; \
    dpkg-query -W -f '${Package}\n' | sort > /tmp/packages-before; \
    apt-get update; \
    DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends openjdk-17-jre-headless; \
    store=/etc/integration/java-truststore.p12; \
    keytool -importkeystore -noprompt -srckeystore /etc/ssl/certs/java/cacerts -srcstorepass changeit \
      -destkeystore "$store" -deststoretype PKCS12 -deststorepass changeit; \
    keytool -importcert -noprompt -alias integration-test-authority -file /etc/integration/ca.pem \
      -keystore "$store" -storetype PKCS12 -storepass changeit; \
    keytool -list -keystore "$store" -storetype PKCS12 -storepass changeit -alias integration-test-authority; \
    chmod 0644 "$store"; \
    dpkg-query -W -f '${Package}\n' | sort > /tmp/packages-after; \
    comm -13 /tmp/packages-before /tmp/packages-after | xargs -r env DEBIAN_FRONTEND=noninteractive apt-get purge -y; \
    rm -rf /var/lib/apt/lists/* /tmp/packages-before /tmp/packages-after; \
    ! command -v java
ENV JAVA_TOOL_OPTIONS="-Djavax.net.ssl.trustStore=/etc/integration/java-truststore.p12 -Djavax.net.ssl.trustStoreType=PKCS12 -Djavax.net.ssl.trustStorePassword=changeit"

# The GitHub CLI, which GitHub's ubuntu runners ship and the base image lacks:
# the release at GH_VERSION (integration.gh) for this architecture, checked
# against GH_SHA256, pinned in versions.json (integration.ghSha256), never
# against a file from the release itself.
ARG GH_VERSION
ARG GH_SHA256
RUN set -eu; \
    [ -n "$GH_SHA256" ] || { echo "GH_SHA256 is empty" >&2; exit 1; }; \
    case "$(uname -m)" in aarch64 | arm64) arch=arm64 ;; x86_64) arch=amd64 ;; *) echo "no gh release for $(uname -m)" >&2; exit 1 ;; esac; \
    asset="gh_${GH_VERSION}_linux_${arch}.tar.gz"; \
    base="https://github.com/cli/cli/releases/download/v${GH_VERSION}"; \
    cd /tmp; \
    curl -fsSL -o "$asset" "$base/$asset"; \
    echo "$GH_SHA256  $asset" | sha256sum -c -; \
    tar -xzf "$asset"; \
    install -m 0755 "gh_${GH_VERSION}_linux_${arch}/bin/gh" /usr/local/bin/gh; \
    rm -rf "$asset" "gh_${GH_VERSION}_linux_${arch}"; \
    gh --version

# The shared libraries a Chrome needs, which GitHub's ubuntu runners have (they
# ship Chrome) and the base image lacks: puppeteer's chrome-headless-shell,
# which mermaid-cli renders with in the check-diagrams step, otherwise exits
# 127 (`ldd` names these as not found). On arm64 it renders without some of
# them, so a laptop's run passed while the nightly's amd64 one failed on
# libatk-bridge2.0-0t64 and libcups2t64.
RUN apt-get update \
 && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
      libnspr4 libnss3 libatk1.0-0t64 libatk-bridge2.0-0t64 libatspi2.0-0t64 \
      libcups2t64 libxcomposite1 libxdamage1 libxfixes3 libxrandr2 libgbm1 \
      libxkbcommon0 libasound2t64 \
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
