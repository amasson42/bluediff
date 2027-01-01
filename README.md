# Bluediff

Shows Unreal Engine Blueprint diffs as graphs, inside the commit, pull request and compare pages of Gitea, Forgejo and GitLab.

It also shows the widgets, bindings and animations of UI widgets, the state machines of animation Blueprints, materials with their functions and instances, data tables, data assets, structures, enumerations, curves, string tables, textures, behavior trees, state trees, animation montages, blend spaces, control rigs, Niagara effects, PCG graphs, MetaSounds, level sequences, sound cues, skeletons, physics assets, IK rigs and retargeters, and maps, with their actors in the `.umap` or in a file each. For any other asset, such as a mesh or a sound, it shows the settings and the preview.

A button lists all changed assets of the page, with the name, the kind and the changes of each. Every graph and node has a link to send to somebody. In a file, two buttons go from one change to the next, and a search finds any node or value. The page of a single file has the same view, without a change.

For a file in a merge conflict, it shows what each side changed and where they collide. It does not merge: the changes of one side are to be redone in the Unreal editor.

**In development.** It works in Gitea from 1.19, in Forgejo from 1.21 and in GitLab. See the [milestones](docs/milestones/README.md) and the [design](docs/DESIGN.md).

## Install in a forge

Three ways:

- **On the server**, for all users: follow the [install guide](docs/INSTALL.md). Copy a folder of files, and add one line to the forge's settings.
- **To try it first:** the [example](examples/gitea/README.md) starts a Gitea on your machine with Bluediff already in it.
- **In your browser**, without any change to the server: use the [extension](docs/EXTENSION.md) for Chrome and Firefox.

For a forge that is not in the list, see [how to add one](docs/ADAPTERS.md).

## Run the page

The same viewer also exists as a page where you drop one or two files, or [three for a merge conflict](#a-conflict-on-your-own-machine).

```sh
docker compose up -d --build
```

Then open `http://localhost:8090`. Nothing else has to be installed, and files stay in your browser.

Only the machine itself can open that address. For another address, set `BLUEDIFF_ADDRESS`, or put your reverse proxy settings in `docker-compose.override.yml`, which git ignores. The container listens on port 8080.

### A conflict on your own machine

During a `git merge` that stopped on a Blueprint, write its three versions, then drop them on the page:

```sh
git show :1:Content/BP_Door.uasset > base.uasset      # the common ancestor
git show :2:Content/BP_Door.uasset > local.uasset     # your branch
git show :3:Content/BP_Door.uasset > remote.uasset    # the branch that you merge
```

With LFS, put `| git lfs smudge` before each `>`. The page knows these three names, in any order.

## Published versions

[A workflow](.github/workflows/docker.yml) runs the tests on GitHub, and publishes when they pass:

| When | What |
| --- | --- |
| Each push to `main` | The Docker image `ghcr.io/amasson42/bluediff:main`, for Intel/AMD and ARM: the page, with the files for a forge and the extension |
| Each tag such as `v0.1.0` | The same image as `0.1.0`, `0.1` and `latest`, and a [release](https://github.com/amasson42/bluediff/releases) with the forge files and the extension to download. The tests also run in a real Gitea and Forgejo first |

After a release, two more workflows send the extension to the stores of [Firefox](.github/workflows/firefox.yml) and [Chrome](.github/workflows/chrome.yml). Each one cancels itself when the secrets of its store are not set: see [how to publish the extension](docs/STORES.md).

## Build without Docker

You need Rust with the `wasm32-unknown-unknown` target, and Node 24.

```sh
(cd parser && cargo build --release --lib --target wasm32-unknown-unknown)
npm install
npm run build      # writes dist/ (the page), with forge/ and install/ (for a forge) and extension/ in it
npm run dev        # or: the page, reloaded on each change
```

## Test

```sh
tests/run.sh                              # builds and tests, needs only Docker
tests/forges/run.sh gitea/gitea:28.5.0    # then, in a real forge
```

`tests/run.sh` covers the parser, the comparison, the page in three browsers, the extension's files and the Docker image. Without Docker: `cargo test --release` in `parser/`, and `npx playwright test` after a build.

`tests/forges/run.sh` starts a forge in Docker, fills it with test repositories, runs the tests and removes it. It also takes GitLab images, S3 variants and the extension: see the top of [the script](tests/forges/run.sh).

## Folders

| Folder | Content |
| --- | --- |
| [parser/](parser/README.md) | Reads `.uasset` and `.umap` files. Rust, compiled to WebAssembly |
| [src/parser/](src/parser) | Runs the parser in a web worker, with time and size limits |
| [src/diff/](src/diff) | Compares two versions, or two sides of a conflict with their common ancestor |
| [src/viewer/](src/viewer) | Draws the graphs and the changes |
| [src/forge/](src/forge) | Adds the viewer to the forge's pages |
| [src/extension/](src/extension), [extension/](extension) | The browser extension, its manifest and its build |
| [install/](install) | The lines to add to the forge's settings |
| [examples/](examples/gitea) | A Gitea with Bluediff, to start with Docker Compose |
| [src/page/](src/page) | The standalone page, with the report |
| [tests/](tests) | Tests of the comparison (`unit`), of the page in three browsers, and in real forges (`forges`) |

## License

Do whatever you want from it. It’s vibecoded anyway.

[0BSD](LICENSE): use, change and share it for any purpose, without conditions.

Two folders hold work by others, under their own licenses: [parser/vendor/](parser/vendor) (MIT-0) and [parser/tests/assets/](parser/tests/assets/NOTICE.md) (test files, mostly MIT and Apache-2.0).
