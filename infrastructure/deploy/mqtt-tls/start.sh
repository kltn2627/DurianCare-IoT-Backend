#!/bin/sh
# Waits for the certificate Caddy obtains for API_DOMAIN, starts nginx, and reloads it after every renewal.
set -eu
CERT_DIR=/etc/nginx/certs
mkdir -p "$CERT_DIR"

# Newest certificate for the domain, whichever ACME issuer Caddy used. Returns 1 while there is none.
copy_cert() {
  crt="$(ls -t /caddy-data/caddy/certificates/*/"$API_DOMAIN"/"$API_DOMAIN".crt 2>/dev/null | head -n 1)"
  [ -n "$crt" ] && [ -s "$crt" ] && [ -s "${crt%.crt}.key" ] || return 1
  cp "$crt" "$CERT_DIR/tls.crt"
  cp "${crt%.crt}.key" "$CERT_DIR/tls.key"
  chmod 600 "$CERT_DIR/tls.key"
}

until copy_cert; do
  echo "[mqtt-tls] Waiting for Caddy's certificate for $API_DOMAIN"
  sleep 5
done
echo "[mqtt-tls] Certificate ready; listening on 8883"

(
  while sleep 3600; do
    before="$(cksum < "$CERT_DIR/tls.crt")"
    copy_cert || continue
    if [ "$(cksum < "$CERT_DIR/tls.crt")" != "$before" ]; then
      echo "[mqtt-tls] Certificate renewed; reloading"
      nginx -s reload
    fi
  done
) &
exec nginx -g 'daemon off;'
