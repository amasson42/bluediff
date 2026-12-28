#!/usr/bin/env bash
# Runs the forge tests on one forge, then removes it.
#
#   tests/forges/run.sh gitea/gitea:28.5.0
#   tests/forges/run.sh gitea/gitea:28.5.0 s3           LFS on S3
#   tests/forges/run.sh gitea/gitea:28.5.0 s3-direct    LFS on S3 with SERVE_DIRECT, and a bucket that allows the forge
#   tests/forges/run.sh gitea/gitea:28.5.0 s3-refused   the same, with a bucket that does not
#   tests/forges/run.sh gitea/gitea:28.5.0 subpath      forge under /git/, or /gitlab/ for GitLab
#   tests/forges/run.sh gitlab/gitlab-ce:19.7.0-ce.0    GitLab: needs 4 GB of memory and about 8 minutes
#
# Other arguments go to Playwright. Needs dist/ and node_modules/: run tests/run.sh first, or its build part and "npm ci".
#   EXTENSION=1       with the browser extension in place of the files in the forge, in Chromium. The only way for GitLab before 17.1
#   EXTENSION=both    one after the other
#   FIREFOX=1         also a short test of the extension in Firefox
#   KEEP=1            leaves the forge running
set -euo pipefail
cd "$(dirname "$0")"

export FORGE_IMAGE="$1"; shift
variant=
case "${1:-}" in s3|s3-direct|s3-refused|subpath) variant="$1"; shift ;; esac

FORGE_NAME="$(echo "${FORGE_IMAGE##*/}${variant:+-$variant}" | tr -c 'a-z0-9\n' '-')"
TEST_USER="$(id -u):$(id -g)"
export FORGE_NAME TEST_USER
modes="${EXTENSION:-}"; [ "$modes" != both ] || modes="0 1"
unset EXTENSION
files=(-f docker-compose.tests.yml)
start=(forge)
case "$FORGE_IMAGE" in
  *gitlab*) files+=(-f docker-compose.gitlab.yml); export FORGE_KIND=gitlab FORGE_URL=http://forge/ ;;
  *) files+=(-f docker-compose.yml) ;;
esac
case "$variant" in
  s3) files+=(-f docker-compose.s3.yml) ;;
  s3-direct) files+=(-f docker-compose.s3.yml); export S3_DIRECT=true S3_ALLOW="http://forge"; [ -n "${FORGE_KIND:-}" ] || S3_ALLOW="$S3_ALLOW:3000" ;;
  s3-refused) files+=(-f docker-compose.s3.yml); export S3_DIRECT=true ;;
  subpath) if [ "${FORGE_KIND:-}" = gitlab ]; then
      files+=(-f docker-compose.gitlab-subpath.yml); export FORGE_URL=http://forge/gitlab/
    else
      files+=(-f docker-compose.subpath.yml); start+=(proxy); export FORGE_URL=http://proxy/git/
    fi ;;
esac
compose() { docker compose --progress quiet -p "bluediff-forge-$FORGE_NAME" "${files[@]}" "$@"; }

stage="$(mktemp -d)"
finish() {
  rm -r "$stage"
  [ -n "${KEEP:-}" ] || compose --profile tests down -v --remove-orphans
}
trap finish EXIT

# The same steps as in docs/INSTALL.md.
if [ "${FORGE_KIND:-}" = gitlab ]; then
  mkdir -p "$stage/bluediff"
  cp -r ../../dist/forge/. "$stage/bluediff/"
  cp ../../dist/install/gitlab.rb "$stage/gitlab.rb"
  target=/etc/gitlab/
  if [ "$variant" = subpath ]; then
    sed -i 's|/-/bluediff/|/gitlab/-/bluediff/|' "$stage/gitlab.rb"
    echo "external_url 'http://forge/gitlab'" >> "$stage/gitlab.rb"
  elif [ -n "$variant" ]; then
    [ "$variant" = s3 ] && proxy=true || proxy=false
    cat >> "$stage/gitlab.rb" <<RUBY
gitlab_rails['lfs_object_store_enabled'] = true
gitlab_rails['lfs_object_store_remote_directory'] = 'forge'
gitlab_rails['lfs_object_store_proxy_download'] = $proxy
gitlab_rails['lfs_object_store_connection'] = { 'provider' => 'AWS', 'region' => 'us-east-1', 'aws_access_key_id' => 'only-for-tests', 'aws_secret_access_key' => 'only-for-tests-1', 'endpoint' => 'http://s3:9000', 'path_style' => true }
RUBY
  fi
else
  # Gitea 1.19 and 1.20 have another folder.
  public=public/assets
  case "$FORGE_IMAGE" in *gitea:1.19*|*gitea:1.20*) public=public ;; esac
  mkdir -p "$stage/gitea/$public/bluediff" "$stage/gitea/templates/custom"
  cp -r ../../dist/forge/. "$stage/gitea/$public/bluediff/"
  cp ../../dist/install/footer.tmpl "$stage/gitea/templates/custom/footer.tmpl"
  target=/data/
fi
chmod -R a+rX "$stage"

compose create "${start[@]}"
compose cp "$stage/." "forge:$target"
compose up -d --wait "${start[@]}"
if [ "${FORGE_KIND:-}" = gitlab ]; then
  compose cp gitlab-users.rb forge:/tmp/users.rb
  compose exec -T forge gitlab-rails runner /tmp/users.rb
else
  for user in alice bob; do
    compose exec -T -u git forge sh -c "\$(command -v gitea || command -v forgejo) admin user create --username $user --password only-for-tests-1 --email $user@example.com --must-change-password=false" >/dev/null
  done
fi
compose run --rm -T tests node tests/forges/seed.mjs
failed=0
for mode in ${modes:-0}; do
  if [ "$mode" = 0 ]; then options=(); else options=(-e EXTENSION=1); echo "With the extension:"; fi
  compose run --rm -T "${options[@]}" tests npx playwright test --config tests/forges/playwright.config.ts --output "test-results/forges/$FORGE_NAME-$mode" "$@" || failed=1
done
if [ -n "${FIREFOX:-}" ]; then
  # Without the copy in the forge, which would start first.
  compose exec -T forge sh -c "rm -r /etc/gitlab/bluediff /data/gitea/public/bluediff /data/gitea/public/assets/bluediff 2>/dev/null || true"
  compose up -d --wait firefox
  compose run --rm -T tests node tests/forges/firefox.mjs || failed=1
fi
exit $failed
