# Demo environment for Codespaces / local review. NOT for production: fixed demo keys, mock AI, trust-auth database.
if [ -n "${CODESPACE_NAME:-}" ]; then
  ORIGIN="https://${CODESPACE_NAME}-4173.${GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN:-app.github.dev}"
  RP_ID="${CODESPACE_NAME}-4173.${GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN:-app.github.dev}"
else
  ORIGIN="http://localhost:4173"; RP_ID="localhost"
fi
export DATABASE_URL=postgres://mice_app:mice_app@localhost:5432/mice
export MIGRATION_DATABASE_URL=postgres://postgres@localhost:5432/mice
export AI_PROVIDER=mock TZ=Europe/Istanbul PORT=3001 LOGIN_RATE_LIMIT=1000 INBOUND_EMAIL_SECRET=demo-inbound-secret
export JWT_SECRET=demo-only-jwt-secret-for-codespaces-review-0123456789 GUEST_DATA_KEY=demo-only-guest-data-key
export PUBLIC_BASE_URL="$ORIGIN" CORS_ORIGIN="$ORIGIN" WEBAUTHN_ORIGIN="$ORIGIN" WEBAUTHN_RP_ID="$RP_ID"
export VITE_ALLOWED_HOSTS=".app.github.dev,.githubpreview.dev,localhost"
