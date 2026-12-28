#!/usr/bin/env bash
# Builds Bluediff and runs all its tests, except those in real forges (tests/forges/run.sh). Needs only Docker.
#
#   tests/run.sh                 everything
#   tests/run.sh parser page     only these parts: build, parser, page, extension, image
#
# With VERSION=v1.2.3, the extension has that version.
#
# `build` writes dist/, which `page`, `extension`, `image` and tests/forges/run.sh use.
# After it, the other parts can run at the same time.
set -euo pipefail
cd "$(dirname "$0")/.."

# The same versions as in the Dockerfile and in package.json.
rust=rust:1.100
playwright=mcr.microsoft.com/playwright:v1.66.1-noble
web_ext=web-ext@10.10.0

run() { docker run --rm --init --ulimit core=0 --user "$(id -u):$(id -g)" -e HOME=/tmp -v "$PWD:/workspace" "$@"; }

build() {
  rm -rf dist
  docker build --target all --build-arg VERSION --output . .
}

parser() { run -w /workspace/parser "$rust" cargo test --release --locked; }

# The comparison, and the page in three browsers.
page() { run -w /workspace "$playwright" sh -c 'npm ci --no-fund --no-audit && npx playwright test'; }

# With Mozilla's checker.
extension() { run -w /tmp "$playwright" npx --yes "$web_ext" lint --source-dir /workspace/dist/extension; }

# The image serves what the other parts test, with the files for a forge.
image() {
  local id container file
  id="$(docker build -q --build-arg VERSION .)"
  container="$(docker run -d --read-only --tmpfs /tmp "$id")"
  trap "docker rm -f $container >/dev/null" EXIT
  # The server needs a moment to start.
  for _ in $(seq 50); do
    docker exec "$container" wget -q -T 5 -O /dev/null http://127.0.0.1:8080/ 2>/dev/null && break
    sleep 0.2
  done
  for file in index.html forge/bluediff.js install/footer.tmpl install/gitlab.rb bluediff-extension.zip; do
    docker exec "$container" wget -q -T 5 -O - "http://127.0.0.1:8080/$file" | cmp - "dist/$file"
    echo "Served: $file"
  done
}

[ $# -gt 0 ] || set -- build parser page extension image
for part in "$@"; do
  case "$part" in build|parser|page|extension|image) ;; *) echo "Unknown part: $part" >&2; exit 2 ;; esac
done
for part in "$@"; do
  echo "== $part"
  "$part"
done
