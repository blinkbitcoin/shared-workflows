#!/usr/bin/env bats
# Every assertion ends in `|| fail "..."` - see test_helper.bash.
#
# scripts/integration/test-ca.sh: the certificate authority the integration runs
# trust, and the server certificate the fake github.com presents. Runs the
# real openssl: nothing here is faked.
#
# Covered: a server certificate that verifies against the authority and names
# exactly the hosts given (DNS and IP, only four dotted numbers counted as an
# IP address), no hosts, a missing directory argument,
# the authority and the server certificate being kept on a second call with
# the same hosts, a changed host list re-issuing the server certificate under
# the same authority, an authority or a server certificate within a day of
# expiry being remade, a server certificate that no longer verifies, and both
# certificates signed with SHA-256 (LibreSSL, macOS's openssl, signs with SHA-1
# by default, which Node and OpenSSL 3 clients refuse), a kept SHA-1 one
# re-issued, and the key identifiers Python 3.13's strict verification needs
# (an authority or a server certificate without them remade).

load test_helper

SCRIPT="$REPO_ROOT/scripts/integration/test-ca.sh"

setup() {
  require_cmd openssl
  CA_DIR="$BATS_TEST_TMPDIR/ca"
}

# sans CERT - the subject alternative names of CERT, one per line, sorted.
sans() {
  openssl x509 -in "$1" -noout -text | sed -n '/Subject Alternative Name/{n;p;}' | tr ',' '\n' | sed 's/^ *//' | env LC_ALL=C sort
}

# sum FILE - a checksum of the file's contents, so a rewrite with new bytes shows.
sum() { cksum < "$1"; }

@test "issues a server certificate that verifies against the authority" {
  run bash "$SCRIPT" "$CA_DIR" github.com api.github.com
  [ "$status" -eq 0 ] || fail "status $status: $output"
  contains "$output" "integration: making the authority" || fail "the authority phase is not logged: $output"
  contains "$output" "integration: issuing the server certificate" || fail "the server certificate phase is not logged: $output"
  # The caller (run.sh) holds a group open, and groups do not nest.
  [[ "$output" != *"::group::"* && "$output" != *"trace: "* ]] || fail "test-ca.sh opened a group of its own: $output"
  openssl verify -CAfile "$CA_DIR/ca.pem" "$CA_DIR/server.pem" || fail "server.pem does not verify against ca.pem"
  [ -s "$CA_DIR/server-key.pem" ] || fail "server-key.pem was not written"
  [ -s "$CA_DIR/ca-key.pem" ] || fail "ca-key.pem was not written"
}

@test "only four dotted numbers are an IP name: 1.2, 1.2.3.4.5 and 1234.1.1.1 are DNS names" {
  run bash "$SCRIPT" "$CA_DIR" 1.2 1.2.3.4.5 1234.1.1.1 192.168.0.1
  [ "$status" -eq 0 ] || fail "status $status: $output"
  local want got
  want="$(printf '%s\n' DNS:1.2 DNS:1.2.3.4.5 DNS:1234.1.1.1 'IP Address:192.168.0.1' | env LC_ALL=C sort)"
  got="$(sans "$CA_DIR/server.pem")"
  [ "$got" = "$want" ] || fail "subject alternative names: $got (wanted $want)"
}

@test "the subject alternative names are the hosts given, an address as an IP" {
  run bash "$SCRIPT" "$CA_DIR" github.com api.github.com codeload.github.com 10.0.0.7
  [ "$status" -eq 0 ] || fail "status $status: $output"
  local want got
  want="$(printf '%s\n' DNS:github.com DNS:api.github.com DNS:codeload.github.com 'IP Address:10.0.0.7' | env LC_ALL=C sort)"
  got="$(sans "$CA_DIR/server.pem")"
  [ "$got" = "$want" ] || fail "subject alternative names: $got (wanted $want)"
}

@test "the authority and the server certificate are valid for about 30 days" {
  bash "$SCRIPT" "$CA_DIR" github.com
  openssl x509 -in "$CA_DIR/ca.pem" -noout -checkend $((29 * 86400)) || fail "ca.pem expires within 29 days"
  openssl x509 -in "$CA_DIR/server.pem" -noout -checkend $((29 * 86400)) || fail "server.pem expires within 29 days"
  run openssl x509 -in "$CA_DIR/ca.pem" -noout -checkend $((31 * 86400))
  [ "$status" -eq 1 ] || fail "ca.pem is valid for more than 31 days"
}

@test "no hosts is a usage error" {
  run bash "$SCRIPT" "$CA_DIR"
  [ "$status" -eq 1 ] || fail "status $status: $output"
  [[ "$output" == *"usage:"* ]] || fail "no usage line: $output"
  [ ! -e "$CA_DIR/ca.pem" ] || fail "an authority was made for an empty host list"
}

@test "no arguments is a usage error" {
  run bash "$SCRIPT"
  [ "$status" -eq 1 ] || fail "status $status: $output"
  [[ "$output" == *"usage:"* ]] || fail "no usage line: $output"
}

@test "a second call with the same hosts writes nothing new" {
  bash "$SCRIPT" "$CA_DIR" github.com api.github.com
  local before_ca before_server before_key
  before_ca="$(sum "$CA_DIR/ca.pem")"
  before_server="$(sum "$CA_DIR/server.pem")"
  before_key="$(sum "$CA_DIR/server-key.pem")"
  touch -t 202001010000 "$CA_DIR"/*.pem "$CA_DIR/server-hosts"
  run bash "$SCRIPT" "$CA_DIR" api.github.com github.com
  [ "$status" -eq 0 ] || fail "status $status: $output"
  [ "$(sum "$CA_DIR/ca.pem")" = "$before_ca" ] || fail "ca.pem changed"
  [ "$(sum "$CA_DIR/server.pem")" = "$before_server" ] || fail "server.pem changed"
  [ "$(sum "$CA_DIR/server-key.pem")" = "$before_key" ] || fail "server-key.pem changed"
  [ -z "$(find "$CA_DIR" -type f -newermt 2020-01-02)" ] || fail "a file was rewritten: $(find "$CA_DIR" -type f -newermt 2020-01-02)"
  [[ "$output" != *"integration: "* ]] || fail "a kept authority still ran a phase: $output"
}

@test "a changed host list re-issues the server certificate and keeps the authority" {
  bash "$SCRIPT" "$CA_DIR" github.com
  local before_ca before_server
  before_ca="$(sum "$CA_DIR/ca.pem")"
  before_server="$(sum "$CA_DIR/server.pem")"
  run bash "$SCRIPT" "$CA_DIR" github.com api.github.com
  [ "$status" -eq 0 ] || fail "status $status: $output"
  [ "$(sum "$CA_DIR/ca.pem")" = "$before_ca" ] || fail "the authority was remade"
  [ "$(sum "$CA_DIR/server.pem")" != "$before_server" ] || fail "the server certificate was kept"
  [ "$(sans "$CA_DIR/server.pem")" = "$(printf '%s\n' DNS:api.github.com DNS:github.com)" ] || fail "new hosts missing: $(sans "$CA_DIR/server.pem")"
  openssl verify -CAfile "$CA_DIR/ca.pem" "$CA_DIR/server.pem" || fail "server.pem does not verify"
}

@test "an authority expiring within a day is remade, and so is the server certificate" {
  mkdir -p "$CA_DIR"
  openssl ecparam -name prime256v1 -genkey -noout -out "$CA_DIR/ca-key.pem"
  # Fails the expiry check alone: it carries the subject key identifier the
  # key identifier check wants.
  printf '[req]\ndistinguished_name = dn\nprompt = no\n[dn]\nCN = short lived\n[ca]\nbasicConstraints = critical,CA:TRUE\nkeyUsage = critical,keyCertSign,cRLSign\nsubjectKeyIdentifier = hash\n' > "$BATS_TEST_TMPDIR/ca.cnf"
  openssl req -new -x509 -sha256 -key "$CA_DIR/ca-key.pem" -days 1 -config "$BATS_TEST_TMPDIR/ca.cnf" -extensions ca -out "$CA_DIR/ca.pem"
  openssl x509 -in "$CA_DIR/ca.pem" -noout -text | grep -q 'Subject Key Identifier' || fail "the planted authority has no subject key identifier"
  ! openssl x509 -in "$CA_DIR/ca.pem" -noout -checkend 86400 || fail "the planted authority is valid for another day"
  openssl x509 -in "$CA_DIR/ca.pem" -noout -checkend 3600 || fail "the planted authority is already expired"
  local before
  before="$(sum "$CA_DIR/ca.pem")"
  run bash "$SCRIPT" "$CA_DIR" github.com
  [ "$status" -eq 0 ] || fail "status $status: $output"
  [ "$(sum "$CA_DIR/ca.pem")" != "$before" ] || fail "the expiring authority was kept"
  openssl x509 -in "$CA_DIR/ca.pem" -noout -checkend $((29 * 86400)) || fail "the new authority is not valid for 29 days"
  openssl verify -CAfile "$CA_DIR/ca.pem" "$CA_DIR/server.pem" || fail "server.pem does not verify against the new authority"
}

@test "a server certificate expiring within a day is re-issued under the same authority" {
  bash "$SCRIPT" "$CA_DIR" github.com
  local before_ca
  before_ca="$(sum "$CA_DIR/ca.pem")"
  # A server certificate for the same hosts that lives one day.
  # It fails the expiry check alone: signed with SHA-256, verifying, naming the
  # host, with both key identifiers.
  printf '[x]\nsubjectAltName=DNS:github.com\nsubjectKeyIdentifier=hash\nauthorityKeyIdentifier=keyid:always\n' > "$BATS_TEST_TMPDIR/ext.cnf"
  openssl req -new -key "$CA_DIR/server-key.pem" -subj "/CN=github.com" -out "$BATS_TEST_TMPDIR/s.csr"
  openssl x509 -req -sha256 -in "$BATS_TEST_TMPDIR/s.csr" -CA "$CA_DIR/ca.pem" -CAkey "$CA_DIR/ca-key.pem" -CAcreateserial \
    -days 1 -extfile "$BATS_TEST_TMPDIR/ext.cnf" -extensions x -out "$CA_DIR/server.pem"
  openssl verify -CAfile "$CA_DIR/ca.pem" "$CA_DIR/server.pem" > /dev/null 2>&1 || fail "the planted certificate does not verify"
  local planted
  planted="$(openssl x509 -in "$CA_DIR/server.pem" -noout -text)"
  [[ "$planted" == *"ecdsa-with-SHA256"* && "$planted" == *"X509v3 Subject Key Identifier"* && "$planted" == *"X509v3 Authority Key Identifier"* ]] \
    || fail "the planted certificate fails a check other than expiry: $planted"
  ! openssl x509 -in "$CA_DIR/server.pem" -noout -checkend 86400 || fail "the planted certificate is valid for another day"
  local before_server
  before_server="$(sum "$CA_DIR/server.pem")"
  run bash "$SCRIPT" "$CA_DIR" github.com
  [ "$status" -eq 0 ] || fail "status $status: $output"
  [ "$(sum "$CA_DIR/ca.pem")" = "$before_ca" ] || fail "the authority was remade"
  [ "$(sum "$CA_DIR/server.pem")" != "$before_server" ] || fail "the expiring server certificate was kept"
  openssl x509 -in "$CA_DIR/server.pem" -noout -checkend $((29 * 86400)) || fail "the new server certificate is not valid for 29 days"
}

@test "a server certificate that does not verify against the authority is re-issued" {
  bash "$SCRIPT" "$CA_DIR" github.com
  # Another authority's certificate in its place, for the same host list.
  local other="$BATS_TEST_TMPDIR/other"
  bash "$SCRIPT" "$other" github.com
  cp "$other/server.pem" "$CA_DIR/server.pem"
  run bash "$SCRIPT" "$CA_DIR" github.com
  [ "$status" -eq 0 ] || fail "status $status: $output"
  openssl verify -CAfile "$CA_DIR/ca.pem" "$CA_DIR/server.pem" || fail "server.pem still does not verify"
  [ "$(sum "$CA_DIR/server.pem")" != "$(sum "$other/server.pem")" ] || fail "the foreign certificate was kept"
}

@test "both certificates are signed with SHA-256, which current TLS clients require" {
  run bash "$SCRIPT" "$CA_DIR" github.com
  [ "$status" -eq 0 ] || fail "status $status: $output"
  local file text
  for file in ca.pem server.pem; do
    text="$(openssl x509 -in "$CA_DIR/$file" -noout -text)"
    [[ "$text" == *"Signature Algorithm: ecdsa-with-SHA256"* ]] || fail "$file is not signed with SHA-256: $(grep 'Signature Algorithm' <<< "$text")"
  done
}

@test "a server certificate signed with SHA-1 is re-issued, though it verifies and names the hosts" {
  bash "$SCRIPT" "$CA_DIR" github.com
  printf '[x]\nsubjectAltName=DNS:github.com\nauthorityKeyIdentifier=keyid\n' > "$BATS_TEST_TMPDIR/ext.cnf"
  openssl req -new -key "$CA_DIR/server-key.pem" -subj "/CN=github.com" -out "$BATS_TEST_TMPDIR/s.csr"
  openssl x509 -req -sha1 -in "$BATS_TEST_TMPDIR/s.csr" -CA "$CA_DIR/ca.pem" -CAkey "$CA_DIR/ca-key.pem" -CAcreateserial \
    -days 30 -extfile "$BATS_TEST_TMPDIR/ext.cnf" -extensions x -out "$CA_DIR/server.pem"
  # The planted certificate fails the SHA-256 check alone: it verifies, names
  # the host and carries an authority key identifier.
  local planted
  openssl verify -CAfile "$CA_DIR/ca.pem" "$CA_DIR/server.pem" > /dev/null 2>&1 || fail "the planted certificate does not verify"
  planted="$(openssl x509 -in "$CA_DIR/server.pem" -noout -text)"
  [[ "$planted" == *"ecdsa-with-SHA1"* ]] || fail "the planted certificate is not signed with SHA-1"
  [[ "$planted" == *"X509v3 Authority Key Identifier"* ]] || fail "the planted certificate has no authority key identifier"
  [[ "$planted" == *"DNS:github.com"* ]] || fail "the planted certificate does not name github.com"
  run bash "$SCRIPT" "$CA_DIR" github.com
  [ "$status" -eq 0 ] || fail "status $status: $output"
  contains "$output" "integration: issuing the server certificate" || fail "the SHA-1 certificate was kept: $output"
  local text
  text="$(openssl x509 -in "$CA_DIR/server.pem" -noout -text)"
  [[ "$text" == *"Signature Algorithm: ecdsa-with-SHA256"* ]] || fail "server.pem is not signed with SHA-256"
}

@test "an authority file without its key is remade" {
  bash "$SCRIPT" "$CA_DIR" github.com
  local before
  before="$(sum "$CA_DIR/ca.pem")"
  rm "$CA_DIR/ca-key.pem"
  run bash "$SCRIPT" "$CA_DIR" github.com
  [ "$status" -eq 0 ] || fail "status $status: $output"
  [ -s "$CA_DIR/ca-key.pem" ] || fail "ca-key.pem was not remade"
  [ "$(sum "$CA_DIR/ca.pem")" != "$before" ] || fail "ca.pem was kept without its key"
  openssl verify -CAfile "$CA_DIR/ca.pem" "$CA_DIR/server.pem" || fail "server.pem does not verify"
}

@test "an openssl that fails is reported" {
  stub_cmd openssl 'exit 3'
  run bash "$SCRIPT" "$CA_DIR" github.com
  [ "$status" -ne 0 ] || fail "a failing openssl was ignored"
  [[ "$output" == *"openssl"* ]] || fail "openssl not named: $output"
}

@test "the authority has a subject key identifier and the server certificate both, which Python 3.13's strict check requires" {
  run bash "$SCRIPT" "$CA_DIR" github.com
  [ "$status" -eq 0 ] || fail "status $status: $output"
  local text
  text="$(openssl x509 -in "$CA_DIR/ca.pem" -noout -text)"
  [[ "$text" == *"X509v3 Subject Key Identifier"* ]] || fail "ca.pem has no subject key identifier"
  text="$(openssl x509 -in "$CA_DIR/server.pem" -noout -text)"
  [[ "$text" == *"X509v3 Subject Key Identifier"* ]] || fail "server.pem has no subject key identifier"
  [[ "$text" == *"X509v3 Authority Key Identifier"* ]] || fail "server.pem has no authority key identifier"
}

@test "a server certificate without an authority key identifier is re-issued, though it verifies and names the hosts" {
  bash "$SCRIPT" "$CA_DIR" github.com
  # LibreSSL and OpenSSL 3.0 add no key identifiers unless asked; OpenSSL 3.2 does.
  printf '[x]\nsubjectAltName=DNS:github.com\n' > "$BATS_TEST_TMPDIR/ext.cnf"
  openssl req -new -key "$CA_DIR/server-key.pem" -subj "/CN=github.com" -out "$BATS_TEST_TMPDIR/s.csr"
  openssl x509 -req -sha256 -in "$BATS_TEST_TMPDIR/s.csr" -CA "$CA_DIR/ca.pem" -CAkey "$CA_DIR/ca-key.pem" -CAcreateserial \
    -days 30 -extfile "$BATS_TEST_TMPDIR/ext.cnf" -extensions x -out "$CA_DIR/server.pem"
  openssl x509 -in "$CA_DIR/server.pem" -noout -text | grep -q 'Authority Key Identifier' && skip "this openssl always adds an authority key identifier"
  run bash "$SCRIPT" "$CA_DIR" github.com
  [ "$status" -eq 0 ] || fail "status $status: $output"
  contains "$output" "integration: issuing the server certificate" || fail "the certificate without key identifiers was kept: $output"
  openssl x509 -in "$CA_DIR/server.pem" -noout -text | grep -q 'Authority Key Identifier' || fail "the re-issued server.pem has no authority key identifier"
}

@test "an authority without a subject key identifier is remade, and the server certificate with it" {
  bash "$SCRIPT" "$CA_DIR" github.com
  printf '[req]\ndistinguished_name=dn\nprompt=no\n[dn]\nCN=old\n[ca]\nbasicConstraints=critical,CA:TRUE\n' > "$BATS_TEST_TMPDIR/ca.cnf"
  openssl req -new -x509 -sha256 -key "$CA_DIR/ca-key.pem" -days 30 -config "$BATS_TEST_TMPDIR/ca.cnf" -extensions ca -out "$CA_DIR/ca.pem"
  openssl x509 -in "$CA_DIR/ca.pem" -noout -text | grep -q 'Subject Key Identifier' && skip "this openssl always adds a subject key identifier"
  run bash "$SCRIPT" "$CA_DIR" github.com
  [ "$status" -eq 0 ] || fail "status $status: $output"
  contains "$output" "integration: making the authority" || fail "the authority without a subject key identifier was kept: $output"
  openssl x509 -in "$CA_DIR/ca.pem" -noout -text | grep -q 'Subject Key Identifier' || fail "the remade ca.pem has no subject key identifier"
  openssl verify -CAfile "$CA_DIR/ca.pem" "$CA_DIR/server.pem" || fail "server.pem was not re-issued under the new authority"
}

@test "thousands of hosts: the subject is the first of them, in sorted order" {
  # More than a pipe holds (64 KiB) of host names: a `| head -n 1` leaves the
  # writer dead of SIGPIPE, and pipefail ends the script with 141.
  local hosts
  hosts="$(awk 'BEGIN { for (i = 0; i < 3000; i++) printf "host-%05d.with-a-rather-long-name-to-fill-the-pipe.example\n", i }')"
  # shellcheck disable=SC2086 # one argument per host
  run bash "$SCRIPT" "$CA_DIR" aaa.example $hosts
  [ "$status" -eq 0 ] || fail "status $status: ${output:0:500}"
  openssl x509 -in "$CA_DIR/server.pem" -noout -subject | grep -q 'CN *= *aaa.example$' || fail "subject: $(openssl x509 -in "$CA_DIR/server.pem" -noout -subject)"
}
