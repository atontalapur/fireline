# scripts

Deploy and data helpers (#4, #23). `fetch-data.sh` and `deploy.sh` run from any directory.

| script | what |
|---|---|
| `fetch-data.sh` | Downloads the production dataset (`gs://fireline-space-apps-data/public/v1/`, minus figures) into `data/v1/`. Needs curl and python3; the bucket is public, so no login. Re-running skips files whose size and MD5 match the bucket, and the script fails if any file listed in `index.json` is missing or has the wrong sha256. |
| `deploy.sh` | Builds the image with Cloud Build (`cloudbuild.yaml`, which passes the Maps browser key as a build arg) and deploys it to Cloud Run as a public service. Refuses to run from a dirty working tree (the image is tagged with the commit) or when `data/v1/` is incomplete, has a file that does not match its sha256 in `index.json`, or has a different `index.json` from the bucket. After deploying it requests `/`, `/method`, `/api/weather` and `/api/series`, and exits 1 if any of them does not return 200. It does not roll back. |

```bash
scripts/fetch-data.sh
scripts/deploy.sh   # reads .env; needs gcloud signed in to GOOGLE_CLOUD_PROJECT
```

`deploy.sh` stops before building if `GOOGLE_CLOUD_PROJECT` or `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` is empty. The browser key is compiled into the site, which has no map, drawing or search without it.

`deploy.sh` replaces the service's env vars with these, taken from the shell or `.env` (a non-empty shell value wins), and warns about each one that is unset (an unset var is removed from the service): `GOOGLE_CLOUD_PROJECT`, `GEMINI_MODEL` (default `gemini-3.5-flash`), `GEMINI_LOCATION` (default `global`), `GOOGLE_MAPS_SERVER_KEY`, `DATA_BUCKET` (default `fireline-space-apps-data`), `PUBLIC_BASE_URL`. Optional overrides: `REGION` (default `us-central1`), `SERVICE` (default `fireline`).

The Cloud Run service account needs the Vertex AI User role for the chat to work.

`GOOGLE_MAPS_SERVER_KEY` is set as a plain env var, readable by anyone with view access to the service. Move it to Secret Manager (`--set-secrets`) if more people get project access.

`lib.sh` holds the functions both scripts share. The tests stub gcloud, curl and docker:

```bash
uv run --project pipeline pytest scripts/test_scripts.py
```
