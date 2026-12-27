# 3. Gitea and Forgejo

**Done when:** on every version in the test list, commit and pull request pages show the graph diff of a changed Blueprint, for files in git, in LFS on disk and in LFS on S3, in a private repository.

## Find the files

- [x] Find each `.uasset` through `data-old-filename` and `data-new-filename`, present from Gitea 1.19 to 28.5 and in Forgejo
- [x] Handle files that the page loads later ("Show more files")
- [x] Add a "Graph" button to each file, and open the viewer in place of "binary file not shown"
- [x] Load the viewer only when it is opened, so other pages stay fast

## Get both versions

The forge's API ignores the browser's login, so the script uses the normal web addresses.

- [x] Commit page: take the parent commit from the page, then download `/media/commit/{commit}/{path}` for each side
- [x] Pull request: find the exact ID of both versions through `{pull request}.diff`, then download `/media/blob/{id}`
- [x] Pull request limited to one commit, to its first commits, or to a range of commits
- [x] Added, deleted and renamed files
- [x] LFS file missing from the repository: the forge returns the small pointer file without an error. Detect it, and try the fork the pull request comes from
- [x] Clear message when a version cannot be downloaded

## LFS on S3

- [x] Default setting: the forge sends the file itself, so there is nothing to configure
- [x] `SERVE_DIRECT = true`: the forge redirects the browser to S3. If S3 refuses the browser, Gitea can send the file itself. For Forgejo, document the rule the bucket needs, and show a message that explains it

## Install

- [x] Files to copy into the custom folder, and one line in `templates/custom/footer.tmpl`. The files go in `public/bluediff` on Gitea 1.19 and 1.20, and in `public/assets/bluediff` from 1.21
- [x] Same steps for Docker and for a normal install, with a forge under a sub-path such as `/git/`
- [x] How to update and remove it
- [x] Warning: the script runs with each user's login, so only install it from a source you trust

## Test list

- [x] Gitea 1.19, the last release of each later series, and the newest one
- [x] Forgejo: the oldest supported release, the long-term one, and the newest one
- [x] Chrome, Firefox and Safari (its engine, WebKit)
- [x] LFS on disk, on S3, and on S3 with `SERVE_DIRECT`
- [x] The forge page still works if the script fails
