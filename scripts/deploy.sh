#!/usr/bin/env bash
# Build the image with Cloud Build and deploy it to Cloud Run.
#
# `gcloud run deploy --source .` cannot pass Docker build args, and the Maps browser key
# (NEXT_PUBLIC_GOOGLE_MAPS_API_KEY) must be present at build time, so this script builds with
# Cloud Build (cloudbuild.yaml) and then deploys the pushed image.
#
# Usage:
#   scripts/fetch-data.sh        # bake the production dataset into the image
#   scripts/deploy.sh            # reads .env from the repo root if present;
#                                # non-empty shell variables win over .env
#
# Required: GOOGLE_CLOUD_PROJECT, NEXT_PUBLIC_GOOGLE_MAPS_API_KEY. Optional: REGION (us-central1),
# SERVICE (fireline), GOOGLE_MAPS_SERVER_KEY, GEMINI_MODEL, GEMINI_LOCATION, DATA_BUCKET,
# PUBLIC_BASE_URL.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
# shellcheck source=scripts/lib.sh
. scripts/lib.sh

if [ -f .env ]; then
  load_env ./.env
fi

: "${GOOGLE_CLOUD_PROJECT:?Set GOOGLE_CLOUD_PROJECT (see infra/README.md)}"
# The key is compiled into the client bundle, so it cannot be added after the build.
: "${NEXT_PUBLIC_GOOGLE_MAPS_API_KEY:?Set the Google Maps browser key in .env or the shell; without it the site has no map, drawing or search}"
REGION="${REGION:-us-central1}"
SERVICE="${SERVICE:-fireline}"
REPO="cloud-run-source-deploy"
DATA_BUCKET="${DATA_BUCKET:-fireline-space-apps-data}"

# Cloud Build uploads the working tree, so tag only clean trees with the commit they match.
if [ -n "$(git status --porcelain)" ]; then
  echo "The working tree has uncommitted changes; commit or stash them before deploying." >&2
  exit 1
fi
IMAGE="$REGION-docker.pkg.dev/$GOOGLE_CLOUD_PROJECT/$REPO/$SERVICE:$(git rev-parse --short HEAD)"

# The image must ship the full dataset that is in the bucket, not mock, mixed or outdated files.
FETCH="DATA_BUCKET=$DATA_BUCKET scripts/fetch-data.sh"
if [ ! -f data/v1/index.json ]; then
  echo "data/v1/index.json is missing. Run: $FETCH" >&2
  exit 1
fi
if ! verify_dataset data/v1; then
  echo "Run: $FETCH" >&2
  exit 1
fi
# Object metadata is not cached, unlike the public index.json URL.
if ! remote_md5="$(curl -fsS "https://storage.googleapis.com/storage/v1/b/$DATA_BUCKET/o/public%2Fv1%2Findex.json?fields=md5Hash" \
  | python3 -c 'import json, sys; print(json.load(sys.stdin)["md5Hash"])' 2>/dev/null)"; then
  echo "Could not read gs://$DATA_BUCKET/public/v1/index.json to compare it with data/v1/." >&2
  exit 1
fi
if [ "$(md5_b64 data/v1/index.json)" != "$remote_md5" ]; then
  echo "data/v1/index.json differs from gs://$DATA_BUCKET/public/v1/index.json. Run: $FETCH" >&2
  exit 1
fi

if ! gcloud artifacts repositories describe "$REPO" --location "$REGION" --project "$GOOGLE_CLOUD_PROJECT" >/dev/null 2>&1; then
  gcloud artifacts repositories create "$REPO" --repository-format docker \
    --location "$REGION" --project "$GOOGLE_CLOUD_PROJECT"
fi

gcloud builds submit . \
  --project "$GOOGLE_CLOUD_PROJECT" \
  --config cloudbuild.yaml \
  --substitutions "_IMAGE=$IMAGE,_MAPS_BROWSER_KEY=$NEXT_PUBLIC_GOOGLE_MAPS_API_KEY"

# --env-vars-file replaces every env var on the service, so the file is the complete set.
# Values are JSON-encoded, which YAML reads as double-quoted strings, so any character is safe.
# Unset optional vars are left out and named below, since leaving them out removes them.
ENV_FILE="$(mktemp)"
trap 'rm -f "$ENV_FILE"' EXIT
GEMINI_MODEL="${GEMINI_MODEL:-gemini-3.5-flash}" GEMINI_LOCATION="${GEMINI_LOCATION:-global}" \
DATA_BUCKET="$DATA_BUCKET" python3 - "$ENV_FILE" <<'PY'
import json, os, sys
names = ["GOOGLE_CLOUD_PROJECT", "GEMINI_MODEL", "GEMINI_LOCATION", "DATA_BUCKET", "GOOGLE_MAPS_SERVER_KEY", "PUBLIC_BASE_URL"]
with open(sys.argv[1], "w") as f:
    for n in names:
        v = os.environ.get(n, "")
        if v:
            f.write(f"{n}: {json.dumps(v)}\n")
        else:
            print(f"warning: {n} is not set, so the service will run without it", file=sys.stderr)
PY

gcloud run deploy "$SERVICE" \
  --project "$GOOGLE_CLOUD_PROJECT" \
  --region "$REGION" \
  --image "$IMAGE" \
  --allow-unauthenticated \
  --memory 2Gi \
  --cpu 2 \
  --max-instances 3 \
  --env-vars-file "$ENV_FILE"

URL="$(gcloud run services describe "$SERVICE" --project "$GOOGLE_CLOUD_PROJECT" --region "$REGION" --format 'value(status.url)')"
echo "Deployed: $URL"

# Request every route even after a failure, so the output shows which ones are broken.
failed=0
check() {
  local path="$1" code
  shift
  # curl prints 000 when it cannot connect or times out.
  code="$(curl -sS --max-time 60 -o /dev/null -w '%{http_code}' "$@" "$URL$path")" || true
  echo "$code $path"
  [ "$code" = 200 ] || failed=1
}
check /
check /method
check "/api/weather?region=pantanal&month=2020-09"
check /api/series -X POST -H 'content-type: application/json' \
  -d '{"region":"pantanal","start":"2020-01","end":"2020-12"}'
if [ "$failed" -ne 0 ]; then
  echo "Smoke check failed: the image was deployed to $URL, but not every route returned 200." >&2
  exit 1
fi
