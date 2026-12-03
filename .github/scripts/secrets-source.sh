#!/usr/bin/env bash
# Where a run of the Content or Database workflow takes its database secrets
# from, decided before any job holds a secret:
#
#   repository   repository secrets named for the environment
#                (PRODUCTION_CONTENT_DB_URL, PREVIEW_CONTENT_DB_URL, …) —
#                what works on every GitHub plan, private repositories included;
#   environment  the secrets of a GitHub environment with the environment's
#                name (CONTENT_DB_URL, … in `production` / `preview`) — public
#                repositories, or GitHub Pro / Team for private ones.
#
# This step is given only whether each name is set ("true"/"false"), never a
# value. It writes `source=…` to $GITHUB_OUTPUT.
set -euo pipefail

case "$ENVIRONMENT" in
  production) set_for_environment="$PRODUCTION_SET" ;;
  preview) set_for_environment="$PREVIEW_SET" ;;
  *) echo "::error::Unknown environment: $ENVIRONMENT"; exit 1 ;;
esac

prefix=$(printf '%s' "$ENVIRONMENT" | tr '[:lower:]' '[:upper:]')
if [ "$set_for_environment" = "true" ]; then
  echo "source=repository" >> "$GITHUB_OUTPUT"
  echo "::notice::Database secrets for $ENVIRONMENT: the repository secrets ${prefix}_CONTENT_DB_URL and the rest."
else
  echo "source=environment" >> "$GITHUB_OUTPUT"
  echo "::notice::Database secrets for $ENVIRONMENT: the GitHub environment '$ENVIRONMENT' (no repository secret ${prefix}_CONTENT_DB_URL is set)."
fi
