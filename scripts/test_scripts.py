"""Run deploy.sh and fetch-data.sh under /bin/bash with stubbed gcloud, curl and docker.

Run from the repo root: uv run --project pipeline pytest scripts/test_scripts.py
"""

from __future__ import annotations

import hashlib
import json
import shutil
import subprocess
from pathlib import Path

import pytest

SCRIPTS = Path(__file__).resolve().parent
BUCKET = "fireline-space-apps-data"
SERVICE_URL = "https://fireline.test"

GCLOUD = f"""#!/bin/bash
echo "gcloud $*" >> "$STUB_DIR/calls"
while [ $# -gt 0 ]; do
  case "$1" in
    --env-vars-file) cp "$2" "$STUB_DIR/env-vars" ;;
    describe) [ "$2" = fireline ] && echo "{SERVICE_URL}" ;;
  esac
  shift
done
exit 0
"""

DOCKER = """#!/bin/bash
echo "docker $*" >> "$STUB_DIR/calls"
exit 1
"""

# Serves $STUB_DIR/buckets/<bucket>/ as Cloud Storage and $STUB_DIR/codes.json as the service.
CURL = f"""#!/usr/bin/python3
import base64, hashlib, json, os, sys
from pathlib import Path
from urllib.parse import unquote

stub = Path(os.environ["STUB_DIR"])
args = sys.argv[1:]
with open(stub / "calls", "a") as f:
    f.write("curl " + " ".join(args) + "\\n")
url = next(a for a in args if a.startswith("https://"))
out = args[args.index("-o") + 1] if "-o" in args else "/dev/stdout"


def meta(root, path):
    data = path.read_bytes()
    md5 = base64.b64encode(hashlib.md5(data).digest()).decode()
    return {{"name": path.relative_to(root).as_posix(), "size": str(len(data)), "md5Hash": md5}}


if url.startswith("{SERVICE_URL}"):
    path = url[len("{SERVICE_URL}"):]
    code = json.loads((stub / "codes.json").read_text()).get(path, 200)
    if path == "/api/series" and not ("POST" in args and "-d" in args):
        code = 405
    print("%03d" % code, end="")
    sys.exit(0 if code else 7)

api = "https://storage.googleapis.com/storage/v1/b/"
if url.startswith(api):
    bucket, rest = url[len(api):].split("/o", 1)
    root = stub / "buckets" / bucket
    if rest.startswith("?"):
        items = [meta(root, p) for p in sorted(root.rglob("*")) if p.is_file()]
        body = json.dumps({{"items": items}}).encode()
    else:
        path = root / unquote(rest[1:].split("?")[0])
        if not path.is_file():
            sys.exit(22)
        body = json.dumps(meta(root, path)).encode()
else:
    path = stub / "buckets" / url[len("https://storage.googleapis.com/"):]
    if not path.is_file():
        sys.exit(22)
    body = path.read_bytes()
with open(out, "wb") as f:
    f.write(body)
"""


def write_dataset(root: Path, version: str) -> None:
    (root / "figures").mkdir(parents=True, exist_ok=True)
    names = ["calibration.parquet", "monthly.parquet", "figures/map.png"]
    files = []
    for name in names:
        data = f"{name} {version}".encode()
        (root / name).write_bytes(data)
        files.append({"path": name, "sha256": hashlib.sha256(data).hexdigest()})
    (root / "index.json").write_text(json.dumps({"generated_at": version, "files": files}))


class Sandbox:
    """A clean git repo holding the scripts, with stubs first on PATH."""

    def __init__(self, tmp: Path):
        self.repo = tmp / "repo"
        self.stub = tmp / "stub"
        self.data = self.repo / "data" / "v1"
        (self.repo / "scripts").mkdir(parents=True)
        for script in SCRIPTS.glob("*.sh"):
            shutil.copy(script, self.repo / "scripts")
        (self.repo / ".gitignore").write_text("data/\n.env\n")
        bin_dir = self.stub / "bin"
        bin_dir.mkdir(parents=True)
        for name, body in {"gcloud": GCLOUD, "docker": DOCKER, "curl": CURL}.items():
            (bin_dir / name).write_text(body)
            (bin_dir / name).chmod(0o755)
        (self.stub / "calls").touch()
        self.codes({})
        self.env = {
            "PATH": f"{bin_dir}:/usr/bin:/bin",
            "HOME": str(tmp),
            "STUB_DIR": str(self.stub),
            "GOOGLE_CLOUD_PROJECT": "shell-project",
            "NEXT_PUBLIC_GOOGLE_MAPS_API_KEY": "shell-browser-key",
        }
        git = ["git", "-c", "user.name=t", "-c", "user.email=t@example.com"]
        for args in (["init", "-q"], ["add", "."], ["commit", "-qm", "init"]):
            subprocess.run([*git, *args], cwd=self.repo, env=self.env, check=True)
        write_dataset(self.bucket(), "new")

    def bucket(self, name: str = BUCKET) -> Path:
        return self.stub / "buckets" / name / "public" / "v1"

    def codes(self, codes: dict[str, int]) -> None:
        (self.stub / "codes.json").write_text(json.dumps(codes))

    def run(self, script: str) -> subprocess.CompletedProcess[str]:
        return subprocess.run(
            ["/bin/bash", f"scripts/{script}"],
            cwd=self.repo,
            env=self.env,
            capture_output=True,
            text=True,
        )

    def calls(self) -> str:
        return (self.stub / "calls").read_text()

    def assert_stopped_before_build(self, result: subprocess.CompletedProcess[str]) -> None:
        assert result.returncode != 0, result.stdout + result.stderr
        assert "gcloud" not in self.calls()


@pytest.fixture
def box(tmp_path: Path) -> Sandbox:
    box = Sandbox(tmp_path)
    write_dataset(box.data, "new")
    return box


def test_fetch_then_deploy(box: Sandbox) -> None:
    shutil.rmtree(box.data)
    fetched = box.run("fetch-data.sh")
    assert fetched.returncode == 0, fetched.stderr
    assert not (box.data / "figures").exists()
    deployed = box.run("deploy.sh")
    assert deployed.returncode == 0, deployed.stderr
    assert "gcloud builds submit" in box.calls()
    assert "gcloud run deploy" in box.calls()


def test_fetch_replaces_changed_files_and_keeps_current_ones(box: Sandbox) -> None:
    (box.data / "monthly.parquet").write_bytes(b"old")
    result = box.run("fetch-data.sh")
    assert result.returncode == 0, result.stderr
    assert "up to date  calibration.parquet" in result.stdout
    assert "downloaded  monthly.parquet" in result.stdout


def test_fetch_fails_when_the_bucket_does_not_match_its_index(box: Sandbox) -> None:
    (box.bucket() / "monthly.parquet").write_bytes(b"republished halfway")
    result = box.run("fetch-data.sh")
    assert result.returncode != 0
    assert "monthly.parquet" in result.stderr


def test_deploy_stops_on_mixed_dataset(box: Sandbox) -> None:
    (box.data / "monthly.parquet").write_bytes(b"monthly.parquet old")
    result = box.run("deploy.sh")
    box.assert_stopped_before_build(result)
    assert "monthly.parquet" in result.stderr
    assert "calibration.parquet" not in result.stderr


def test_deploy_stops_on_missing_file(box: Sandbox) -> None:
    (box.data / "monthly.parquet").unlink()
    result = box.run("deploy.sh")
    box.assert_stopped_before_build(result)
    assert "monthly.parquet" in result.stderr


def test_deploy_stops_without_a_dataset(box: Sandbox) -> None:
    shutil.rmtree(box.data)
    result = box.run("deploy.sh")
    box.assert_stopped_before_build(result)
    assert "scripts/fetch-data.sh" in result.stderr


def test_deploy_stops_on_outdated_dataset(box: Sandbox) -> None:
    write_dataset(box.data, "old")
    result = box.run("deploy.sh")
    box.assert_stopped_before_build(result)
    assert "differs from" in result.stderr
    assert f"DATA_BUCKET={BUCKET} scripts/fetch-data.sh" in result.stderr


def test_deploy_stops_when_the_bucket_index_is_unreachable(box: Sandbox) -> None:
    (box.bucket() / "index.json").unlink()
    result = box.run("deploy.sh")
    box.assert_stopped_before_build(result)
    assert f"gs://{BUCKET}/public/v1/index.json" in result.stderr


def test_deploy_compares_with_the_bucket_from_dotenv(box: Sandbox) -> None:
    write_dataset(box.bucket("other-bucket"), "other")
    (box.repo / ".env").write_text("DATA_BUCKET=other-bucket\n")
    result = box.run("deploy.sh")
    box.assert_stopped_before_build(result)
    assert "DATA_BUCKET=other-bucket scripts/fetch-data.sh" in result.stderr


def test_non_empty_shell_values_win_over_dotenv(box: Sandbox) -> None:
    tricky = 'it\'s $HOME "quoted" `x` \\ end'
    box.env["PUBLIC_BASE_URL"] = tricky
    box.env["GOOGLE_MAPS_SERVER_KEY"] = "shell-server-key"
    (box.repo / ".env").write_text(
        "GOOGLE_CLOUD_PROJECT=dotenv-project\n"
        "GOOGLE_MAPS_SERVER_KEY=\n"
        "export PUBLIC_BASE_URL=https://dotenv.test\n"
    )
    result = box.run("deploy.sh")
    assert result.returncode == 0, result.stderr
    env_vars = (box.stub / "env-vars").read_text()
    assert 'GOOGLE_CLOUD_PROJECT: "shell-project"' in env_vars
    assert 'GOOGLE_MAPS_SERVER_KEY: "shell-server-key"' in env_vars
    assert f"PUBLIC_BASE_URL: {json.dumps(tricky)}" in env_vars
    assert "dotenv-project" not in box.calls()


def test_dotenv_fills_unset_and_blank_shell_values(box: Sandbox) -> None:
    del box.env["GOOGLE_CLOUD_PROJECT"]
    box.env["GOOGLE_MAPS_SERVER_KEY"] = ""
    (box.repo / ".env").write_text(
        "# comment\nGOOGLE_CLOUD_PROJECT=dotenv-project\nGOOGLE_MAPS_SERVER_KEY='dotenv key'\n"
    )
    result = box.run("deploy.sh")
    assert result.returncode == 0, result.stderr
    env_vars = (box.stub / "env-vars").read_text()
    assert 'GOOGLE_CLOUD_PROJECT: "dotenv-project"' in env_vars
    assert 'GOOGLE_MAPS_SERVER_KEY: "dotenv key"' in env_vars


SMOKE_PATHS = ["/", "/method", "/api/weather?region=pantanal&month=2020-09", "/api/series"]


def test_smoke_check_covers_every_route(box: Sandbox) -> None:
    result = box.run("deploy.sh")
    assert result.returncode == 0, result.stderr
    for path in SMOKE_PATHS:
        assert f"200 {path}\n" in result.stdout


# The stub prints 000 and exits 7 for code 0, as curl does when the connection fails.
@pytest.mark.parametrize(
    ("path", "code"), [*((path, 500) for path in SMOKE_PATHS), ("/", 0), ("/method", 302)]
)
def test_smoke_check_fails_on_any_non_200(box: Sandbox, path: str, code: int) -> None:
    box.codes({path: code})
    result = box.run("deploy.sh")
    assert result.returncode == 1
    assert f"{code:03d} {path}\n" in result.stdout
    assert "Smoke check failed" in result.stderr
    # One bad route does not hide the others.
    assert result.stdout.count("200 /") == len(SMOKE_PATHS) - 1


@pytest.mark.parametrize("dotenv", ["", "NEXT_PUBLIC_GOOGLE_MAPS_API_KEY=\n"])
def test_deploy_stops_without_a_maps_browser_key(box: Sandbox, dotenv: str) -> None:
    del box.env["NEXT_PUBLIC_GOOGLE_MAPS_API_KEY"]
    (box.repo / ".env").write_text(dotenv)
    result = box.run("deploy.sh")
    box.assert_stopped_before_build(result)
    assert "NEXT_PUBLIC_GOOGLE_MAPS_API_KEY" in result.stderr


def test_deploy_passes_the_maps_browser_key_from_dotenv(box: Sandbox) -> None:
    del box.env["NEXT_PUBLIC_GOOGLE_MAPS_API_KEY"]
    (box.repo / ".env").write_text("NEXT_PUBLIC_GOOGLE_MAPS_API_KEY=dotenv-browser-key\n")
    result = box.run("deploy.sh")
    assert result.returncode == 0, result.stderr
    assert "_MAPS_BROWSER_KEY=dotenv-browser-key" in box.calls()
