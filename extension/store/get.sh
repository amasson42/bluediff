#!/usr/bin/env bash
# Downloads the extension of a published version, and checks that it is the one that was tested.
#
#   extension/store/get.sh v1.2.3 folder     writes folder/bluediff-extension.zip and folder/extension/
set -euo pipefail
version="$1" folder="$2"
[[ "$version" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "::error::Not a version such as v1.2.3: $version"; exit 1; }

gh release download "$version" --dir "$folder" --pattern bluediff-extension.zip --pattern SHA256SUMS
(cd "$folder" && sha256sum --check --ignore-missing SHA256SUMS)
unzip -q "$folder/bluediff-extension.zip" -d "$folder/extension"
found="v$(jq -r .version "$folder/extension/manifest.json")"
[ "$found" = "$version" ] || { echo "::error::The extension of the release $version says that it is $found."; exit 1; }
