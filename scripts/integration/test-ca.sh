#!/usr/bin/env bash
# The certificate authority the integration runs trust, and the server
# certificate the fake github.com presents (docs/decisions/0027).
#
# Usage: test-ca.sh DIR HOST...
#
# Writes DIR/ca.pem and DIR/ca-key.pem (the authority) and DIR/server.pem and
# DIR/server-key.pem (a certificate whose subject alternative names are exactly
# the HOSTs; an IPv4 address becomes an IP name, anything else a DNS name).
#
# The authority lives for the cache, not the run: an existing one is kept
# while it is valid for another day, and the server certificate is issued again
# only when the host list changed, when it expires within a day, when it no
# longer verifies against the authority, when it lacks its key identifiers,
# or when the authority was remade. A
# caller passes a directory under its cache ($XDG_CACHE_HOME/shared-workflows-
# integration/ca), so a second run finds both and writes nothing. Both are
# valid for 30 days. The images bake the authority in (build-images.sh), so a
# kept authority keeps their tags, and the images are not rebuilt.
#
# DIR takes no lock of its own: run.sh, its one caller on the shared cache,
# holds the machine's run lock while it runs this, so every checkout's runs
# write DIR one at a time and never swap the server certificate, or pair one
# run's key with another's authority, under a run still using them.
#
# Only commands LibreSSL (macOS) and OpenSSL 3 share are used: the authority
# is made on the host, which has the first.
set -euo pipefail
source "$(dirname "$0")/../lib/common.sh"

usage="usage: test-ca.sh DIR HOST..."
[ "$#" -ge 2 ] || die "$usage"

dir="$1"
shift

days=30
# One day, in seconds: what a certificate must still have to be kept.
margin=86400

work="$(mktemp -d)"
# shellcheck disable=SC2016 # at_exit runs it later, as a trap would
at_exit 'rm -rf "$work"'
log="$work/openssl.log"

# openssl ARGS... - run openssl, quietly; on failure show what it said.
ossl() {
  openssl "$@" > "$log" 2>&1 || { cat "$log" >&2; die "openssl $1 failed"; }
}

# valid_for_a_day FILE - FILE is a certificate that does not expire within a day.
valid_for_a_day() {
  [ -s "$1" ] && openssl x509 -in "$1" -noout -checkend "$margin" > /dev/null 2>&1
}

# with_key_identifiers FILE NAME... - FILE carries each X509v3 NAME Key
# Identifier. Python 3.13 and later verify strictly (VERIFY_X509_STRICT): an
# authority without a Subject Key Identifier, or a certificate it issued
# without an Authority Key Identifier, fails with "Missing Authority Key
# Identifier", which once made every Semgrep registry fetch fail its TLS
# handshake and Semgrep exit 2 after its retries.
with_key_identifiers() {
  local file="$1" text name
  shift
  text="$(openssl x509 -in "$file" -noout -text 2> /dev/null)" || return 1
  for name in "$@"; do
    [[ "$text" == *"X509v3 $name Key Identifier"* ]] || return 1
  done
}

# signed_with_sha256 FILE - FILE is a certificate signed with SHA-256.
# LibreSSL, macOS's openssl, signs with SHA-1 unless told otherwise, and Node
# and OpenSSL 3 clients refuse a server certificate signed that way, so every
# signature names SHA-256 and a kept certificate is held to it.
signed_with_sha256() {
  local text
  text="$(openssl x509 -in "$1" -noout -text 2> /dev/null)" || return 1
  [[ "$text" == *"Signature Algorithm: ecdsa-with-SHA256"* ]]
}

# The sorted, unique host list, one per line: what server-hosts records.
hosts="$(printf '%s\n' "$@" | env LC_ALL=C sort -u)"

mkdir -p "$dir"

# The authority.
if valid_for_a_day "$dir/ca.pem" && [ -s "$dir/ca-key.pem" ] && with_key_identifiers "$dir/ca.pem" Subject; then
  ca_remade=""
else
  ca_remade=1
  log "integration: making the authority"
  ossl ecparam -name prime256v1 -genkey -noout -out "$work/ca-key.pem"
  cat > "$work/ca.cnf" <<'CNF'
[req]
distinguished_name = dn
prompt = no
[dn]
CN = shared-workflows integration test authority
[ca]
basicConstraints = critical,CA:TRUE
keyUsage = critical,keyCertSign,cRLSign
subjectKeyIdentifier = hash
CNF
  ossl req -new -x509 -sha256 -key "$work/ca-key.pem" -days "$days" -config "$work/ca.cnf" -extensions ca -out "$work/ca.pem"
  mv -f "$work/ca-key.pem" "$dir/ca-key.pem"
  mv -f "$work/ca.pem" "$dir/ca.pem"
  chmod 600 "$dir/ca-key.pem"
fi

# Whether the server certificate on disk can stay.
keep_server=""
if [ -z "$ca_remade" ] && [ -s "$dir/server-key.pem" ] && [ -f "$dir/server-hosts" ] \
  && [ "$(cat "$dir/server-hosts")" = "$hosts" ] && valid_for_a_day "$dir/server.pem" \
  && openssl verify -CAfile "$dir/ca.pem" "$dir/server.pem" > /dev/null 2>&1 \
  && signed_with_sha256 "$dir/server.pem" && with_key_identifiers "$dir/server.pem" Subject Authority; then
  keep_server=1
fi

if [ -z "$keep_server" ]; then
  log "integration: issuing the server certificate"
  names=""
  for host in $hosts; do
    # Four dotted numbers of up to three digits are an IPv4 address; any
    # other name, `1.2` included, is a DNS name.
    if [[ "$host" =~ ^[0-9]{1,3}(\.[0-9]{1,3}){3}$ ]]; then kind=IP; else kind=DNS; fi
    names="${names:+$names,}$kind:$host"
  done
  first="$(printf '%s\n' "$hosts" | sed -n 1p)"
  cat > "$work/server.cnf" <<CNF
[req]
distinguished_name = dn
prompt = no
[dn]
CN = $first
[server]
subjectAltName = $names
extendedKeyUsage = serverAuth
basicConstraints = CA:FALSE
subjectKeyIdentifier = hash
authorityKeyIdentifier = keyid:always
CNF
  ossl ecparam -name prime256v1 -genkey -noout -out "$work/server-key.pem"
  ossl req -new -key "$work/server-key.pem" -config "$work/server.cnf" -out "$work/server.csr"
  ossl x509 -req -sha256 -in "$work/server.csr" -CA "$dir/ca.pem" -CAkey "$dir/ca-key.pem" -CAcreateserial \
    -CAserial "$work/ca.srl" -days "$days" -extfile "$work/server.cnf" -extensions server -out "$work/server.pem"
  printf '%s\n' "$hosts" > "$work/server-hosts"
  mv -f "$work/server-key.pem" "$dir/server-key.pem"
  mv -f "$work/server.pem" "$dir/server.pem"
  mv -f "$work/server-hosts" "$dir/server-hosts"
  chmod 600 "$dir/server-key.pem"
fi
exit
