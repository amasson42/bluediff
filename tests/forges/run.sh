#!/usr/bin/env bash
# Runs the forge tests on one forge, then removes it.
#
#   tests/forges/run.sh gitea/gitea:28.5.0
#   tests/forges/run.sh gitea/gitea:28.5.0 s3           LFS on S3
#   tests/forges/run.sh gitea/gitea:28.5.0 s3-direct    LFS on S3 with SERVE_DIRECT, and a bucket that allows the forge
#   tests/forges/run.sh gitea/gitea:28.5.0 s3-refused   the same, with a bucket that does not
#   tests/forges/run.sh gitea/gitea:28.5.0 subpath      forge under /git/
#
# Other arguments go to Playwright. Build Bluediff first. KEEP=1 leaves the forge running.
set -euo pipefail
cd "$(dirname "$0")"

export FORGE_IMAGE="$1"; shift
variant=
case "${1:-}" in s3|s3-direct|s3-refused|subpath) variant="$1"; shift ;; esac

FORGE_NAME="$(echo "${FORGE_IMAGE##*/}${variant:+-$variant}" | tr -c 'a-z0-9\n' '-')"
TEST_USER="$(id -u):$(id -g)"
export FORGE_NAME TEST_USER
files=(-f docker-compose.yml)
start=(forge)
case "$variant" in
  s3) files+=(-f docker-compose.s3.yml) ;;
  s3-direct) files+=(-f docker-compose.s3.yml); export S3_DIRECT=true S3_ALLOW=http://forge:3000 ;;
  s3-refused) files+=(-f docker-compose.s3.yml); export S3_DIRECT=true ;;
  subpath) files+=(-f docker-compose.subpath.yml); start+=(proxy); export FORGE_URL=http://proxy/git/ ;;
esac
compose() { docker compose --progress quiet -p "bluediff-forge-$FORGE_NAME" "${files[@]}" "$@"; }

stage="$(mktemp -d)"
finish() {
  rm -r "$stage"
  [ -n "${KEEP:-}" ] || compose --profile tests down -v --remove-orphans
}
trap finish EXIT

# The same steps as in docs/INSTALL.md. Gitea 1.19 and 1.20 have another folder.
public=public/assets
case "$FORGE_IMAGE" in *gitea:1.19*|*gitea:1.20*) public=public ;; esac
mkdir -p "$stage/gitea/$public/bluediff" "$stage/gitea/templates/custom"
cp -r ../../dist/forge/. "$stage/gitea/$public/bluediff/"
cp ../../install/footer.tmpl "$stage/gitea/templates/custom/footer.tmpl"
chmod -R a+rX "$stage"

compose create "${start[@]}"
compose cp "$stage/." forge:/data/
compose up -d --wait "${start[@]}"
for user in alice bob; do
  compose exec -T -u git forge sh -c "\$(command -v gitea || command -v forgejo) admin user create --username $user --password only-for-tests-1 --email $user@example.com --must-change-password=false" >/dev/null
done
compose run --rm -T tests node tests/forges/seed.mjs
compose run --rm -T tests npx playwright test --config tests/forges/playwright.config.ts --output "test-results/forges/$FORGE_NAME" "$@"
