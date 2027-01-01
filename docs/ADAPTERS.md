# Add support for another forge

Everything that depends on a forge is in one file, its adapter. The button, the viewer, the installed script and the extension work with any adapter.

Existing ones: [Gitea and Forgejo](../src/forge/gitea.ts), [GitLab](../src/forge/gitlab.ts).

## Start from the example

[tests/adapter/](../tests/adapter) has a pretend forge and an [adapter of about 40 lines](../tests/adapter/example.ts) for it. See it work:

```sh
npm install
npm run dev     # then open http://localhost:5173/tests/adapter/
```

The parser must be built first: see [the README](../README.md#build-without-docker).

## Write the adapter

Copy the example to `src/forge/`, and add it to [adapters.ts](../src/forge/adapters.ts). It answers four questions, and three more that are optional, described in [adapter.ts](../src/forge/adapter.ts):

1. **Is this one of my pages?** Answer `undefined` for any other page, and be strict: the script runs on every page of the site. An address of one forge can look like one of another.
2. **What do small buttons look like?** `buttonClass` holds the forge's own CSS classes.
3. **Which files does the page show?** `files()` gives, for each `.uasset` and `.umap` (`isAsset()` knows them), its box, the place for the button, the place for the graph and the paths. It runs again each time the page changes, so it must be quick and not download anything.
4. **What are the two versions?** `versions()` downloads them.
5. **Which files are in conflict?** `conflicts()` gives their paths, as the forge itself says. It is asked once for each page, so one request is fine. `conflict()` downloads the two versions, and the one of the target branch. Without these two, there is no "Conflict" button.
6. **Which files changed, also those that the page has not loaded?** `all()` gives their paths, for the list of all assets. `versions()` must then work without `box`. Only needed when the forge loads a long page in parts.
7. **What does another file of the same commit contain?** `beside()` downloads it, by its path. Bluediff uses it for the names of the values of enumerations, which only the enumeration's own file has. Without it, they show as "NewEnumerator1".

A page that shows one file, without a change, works too: `versions()` then only gives `after`.

## Find the right versions

This is the difficult part. A wrong version gives a graph that looks right and is false.

- Compare what the forge compares. For a pull request, that is the last common commit and the head, not the tip of the target branch.
- Use commits or file IDs, never branch names: a branch can move while the page is open. The target branch in a conflict is the exception: its newest version is the one to merge with.
- Look at how the page itself gets its data. It often has the commits in an attribute.

Cases to handle:

| Case | What to check |
| --- | --- |
| Added or deleted file | One version is missing. Leave it `undefined` |
| Renamed file | The old path is needed for the old version |
| Two branches compared | The address only has names. Find the commits that the page shows, and the common ancestor if the forge starts from it |
| First commit, merge commit | No parent, or several: the forge compares with the first |
| LFS | Which address gives the real file, and what comes back when the forge does not have it. A pointer file must never reach the viewer |
| LFS on S3 | The forge can send the browser to another site. `download()` handles it, with the extension or with a message |
| Fork | The files may only be in the fork |
| Files that load later, or boxes used again while scrolling | `files()` must give what the page shows now |
| Forge under a sub-path | Do not write addresses that start with `/` by hand |

Use `download()` from [download.ts](../src/forge/download.ts). It uses the page's login, answers `undefined` for a missing file, and throws a `DownloadError` whose message is shown to the user.

## Test on a real forge

Forges run in Docker, are filled with the same repositories, and are removed after the tests:

1. Add the forge to [seed.mjs](../tests/forges/seed.mjs): create a repository, a fork, a reader and a pull request.
2. Add a compose file next to [docker-compose.gitlab.yml](../tests/forges/docker-compose.gitlab.yml), and the start and install steps to [run.sh](../tests/forges/run.sh).
3. Copy [gitlab.spec.ts](../tests/forges/specs/gitlab.spec.ts) and change its addresses and selectors.

```sh
EXTENSION=both tests/forges/run.sh <image>
```

Test the oldest and the newest version that you want to support, and look at the page yourself: a test that counts nodes does not see that they are black.
