#!/usr/bin/env bash
# Runs in the container of code-server: makes a repository with every kind of change, then starts the server.
set -euo pipefail
assets=/workspace/parser/tests/assets
mkdir -p "$HOME" /tmp/repo/Content && cd /tmp/repo
git config --global user.name Test
git config --global user.email test@localhost
git config --global init.defaultBranch main
git init -q

put() { cp "$assets/$1" "Content/$2"; }
# What Git LFS writes in the commit, with the file in its local store.
pointer() {
  local id; id="$(sha256sum "$assets/$1" | cut -d' ' -f1)"
  mkdir -p ".git/lfs/objects/${id:0:2}/${id:2:2}"
  cp "$assets/$1" ".git/lfs/objects/${id:0:2}/${id:2:2}/$id"
  printf 'version https://git-lfs.github.com/spec/v1\noid sha256:%s\nsize %s\n' "$id" "$(stat -c %s "$assets/$1")" > "Content/$2"
}

put 5.5_WBP_HUD_v1.uasset WBP_Commit.uasset
git add . && git commit -qm First
put 5.5_WBP_HUD.uasset WBP_Commit.uasset
put 5.8_WBP_HomeScreen_v1.uasset WBP_Unstaged.uasset
put 5.8_WBP_HomeScreen_v1.uasset WBP_Both.uasset
put 5.6_WBP_Notification_v1.uasset WBP_OldName.uasset
put 5.4_DT_Weather_v1.uasset DT_Deleted.uasset
pointer 5.7_DT_GameDifficulty_v1.uasset DT_Lfs.uasset
printf 'version https://git-lfs.github.com/spec/v1\noid sha256:%064d\nsize 10\n' 0 > Content/DT_LfsMissing.uasset
git add . && git commit -qm Second

put 5.8_WBP_HomeScreen_v2.uasset WBP_Unstaged.uasset
put 5.8_WBP_HomeScreen_v2.uasset WBP_Both.uasset
git mv Content/WBP_OldName.uasset Content/WBP_NewName.uasset
git add Content/WBP_Both.uasset
put 5.8_WBP_HomeScreen_v3.uasset WBP_Both.uasset
rm Content/DT_Deleted.uasset
put 5.7_DT_GameDifficulty.uasset DT_Lfs.uasset
put 5.7_DT_GameDifficulty.uasset DT_LfsMissing.uasset
put 5.4_AC_Combat.uasset AC_Added.uasset

# A file that changes on the disk all the time. Git ignores it, so that the list of changes stays the same.
echo Reload.uasset > .git/info/exclude
(while true; do put 5.4_DT_Weather.uasset Reload.uasset; sleep 4; put 5.7_DT_GameDifficulty.uasset Reload.uasset; sleep 4; done) &

mkdir -p /tmp/data/User
cat > /tmp/data/User/settings.json <<'J'
{ "security.workspace.trust.enabled": false, "workbench.startupEditor": "none", "git.openRepositoryInParentFolders": "always", "workbench.editor.enablePreview": true, "telemetry.telemetryLevel": "off" }
J
server=(/app/code-server/bin/code-server --user-data-dir /tmp/data --extensions-dir /tmp/extensions --disable-telemetry --disable-update-check)
"${server[@]}" --install-extension /workspace/vscode/dist/bluediff.vsix
exec "${server[@]}" --auth none --bind-addr 127.0.0.1:8443 /tmp/repo
