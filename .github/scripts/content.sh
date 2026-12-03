#!/usr/bin/env bash
# The Content workflow's command: `npm run content` with the form's inputs.
# The database secrets arrive in the step's environment, from repository
# secrets or from a GitHub environment (SECRETS_SOURCE says which); this
# script never prints them.
set -euo pipefail

if [ -z "$CONTENT_DB_URL" ] || [ -z "$ADMIN_DB_URL" ]; then
  prefix=$(printf '%s' "$ENVIRONMENT" | tr '[:lower:]' '[:upper:]')
  echo "::error::No database secrets for $ENVIRONMENT. Add them as repository secrets (${prefix}_CONTENT_DB_URL, ${prefix}_CONTENT_DB_WRITE_TOKEN, ${prefix}_ADMIN_DB_URL, ${prefix}_ADMIN_DB_AUTH_TOKEN), or in a GitHub environment named $ENVIRONMENT without the prefix. See docs/CONTENT-FROM-CODE.md, 'Running it from GitHub'."
  exit 1
fi
args=("$ACTION")
if [ "$ACTION" = "undo" ]; then args+=("$ID"); elif [ -n "$ID" ]; then args+=(--plan "$ID"); fi
if [ "$FORCE" = "true" ]; then args+=(--force); fi
if [ -n "$ONLY" ]; then args+=(--only "$ONLY"); fi
args+=(--publish "$PUBLISH" --report content-report.json)
npm run -s content -- "${args[@]}"
