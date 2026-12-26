# shellcheck shell=bash
# Shared by fetch-data.sh and deploy.sh. Must run on bash 3.2 (macOS).

# Base64 MD5, the format the GCS JSON API reports in md5Hash.
md5_b64() {
  python3 -c 'import base64, hashlib, sys; print(base64.b64encode(hashlib.md5(open(sys.argv[1], "rb").read()).digest()).decode())' "$1"
}

# Compare every non-figure file listed in DIR/index.json with its sha256.
verify_dataset() {
  python3 - "$1" <<'PY'
import hashlib, json, os, sys

out = sys.argv[1]
bad = []
for f in json.load(open(os.path.join(out, "index.json")))["files"]:
    name = f["path"]
    if name.startswith("figures/"):
        continue
    path = os.path.join(out, name)
    if not os.path.isfile(path):
        bad.append(f"{name} (missing)")
    elif hashlib.sha256(open(path, "rb").read()).hexdigest() != f["sha256"]:
        bad.append(f"{name} (sha256 mismatch)")
if bad:
    sys.exit(f"{out} does not match its index.json: {', '.join(bad)}")
PY
}

# Export the variables in an env file. Non-empty values already in the environment win.
load_env() {
  local name keep=""
  while IFS= read -r name; do
    if [ -n "${!name:-}" ]; then
      keep+="export $name=$(printf '%q' "${!name}")"$'\n'
    fi
  done < <(sed -nE 's/^[[:space:]]*(export[[:space:]]+)?([A-Za-z_][A-Za-z0-9_]*)=.*/\2/p' "$1")
  set -a
  # shellcheck disable=SC1090
  . "$1"
  set +a
  eval "$keep"
}
