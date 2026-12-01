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

# Node reads neither the system store nor the bundle by default.
ENV NODE_EXTRA_CA_CERTS=/etc/integration/ca.pem \
    SSL_CERT_FILE=/etc/ssl/certs/ca-certificates.crt
