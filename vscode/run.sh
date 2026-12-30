#!/usr/bin/env bash
# Builds the VS Code extension, and tests it in a real code-server. Needs only Docker.
#
#   vscode/run.sh          both
#   vscode/run.sh build    only writes vscode/dist/bluediff.vsix
#   vscode/run.sh test     only tests that file. CODE_SERVER is the image to test with
#
# The parser and node_modules come from the build of Bluediff: `tests/run.sh build`, then `npm install`.
set -euo pipefail
cd "$(dirname "$0")/.."

node=node:24
playwright=mcr.microsoft.com/playwright:v1.66.1-noble
code_server="${CODE_SERVER:-lscr.io/linuxserver/code-server:latest}"

run() { docker run --rm --init --user "$(id -u):$(id -g)" -e HOME=/tmp -v "$PWD:/workspace" -w /workspace/vscode "$@"; }

build() {
  run "$node" sh -ec '
    npm ci --no-fund --no-audit --ignore-scripts
    ../node_modules/.bin/tsc -p .
    node build.mjs
    cd dist/extension
    npx --yes @vscode/vsce@4.1.1 package --no-dependencies --out ../bluediff.vsix'
}

test() {
  local server
  server="$(docker run -d --user "$(id -u):$(id -g)" -e HOME=/tmp/home -v "$PWD:/workspace:ro" --entrypoint bash "$code_server" /workspace/vscode/tests/server.sh)"
  trap "docker rm -f $server >/dev/null" EXIT
  # The browser shares the network of the server: a webview only works on localhost or with HTTPS.
  run --network "container:$server" "$playwright" ../node_modules/.bin/playwright test --config playwright.config.ts "$@" || {
    docker exec "$server" sh -c 'cat /tmp/data/logs/*/exthost*/output_*/*Bluediff*.log /tmp/data/logs/*/exthost*/*Bluediff*/*.log 2>/dev/null' || true
    return 1
  }
}

case "${1:-all}" in
  build) build ;;
  test) shift; test "$@" ;;
  all) build && test ;;
  *) echo "Unknown part: $1" >&2; exit 2 ;;
esac
