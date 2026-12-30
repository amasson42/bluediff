# Bluediff for VS Code

Shows Unreal Engine assets (`.uasset`, `.umap`) as graphs in VS Code and code-server, in place of "The file is not displayed in the text editor because it is either binary or uses an unsupported text encoding".

- A click on a changed asset in Source Control shows the version before on the left and the one after on the right, with the changes marked. This also works for staged changes, renamed files and files of a commit.
- A click on an asset in the Explorer shows its graphs.
- Files in Git LFS are read from the local store, or else downloaded with `git lfs`, which must then be installed where VS Code runs.

**This is a prototype.** Zoom, position and the open graph are not linked between the two halves yet. When the index changes, open the diff again.

## Build and test

`vscode/run.sh` builds `vscode/dist/bluediff.vsix`, then tests it in a real code-server. It needs only Docker, after a build of Bluediff itself: see the top of [the script](https://github.com/amasson42/bluediff/blob/main/vscode/run.sh).

## Install

In the Explorer, right-click `vscode/dist/bluediff.vsix`, choose **Install Extension VSIX**, then reload the window.
