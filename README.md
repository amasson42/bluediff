# Bluediff

Shows Unreal Engine Blueprint diffs as graphs, inside the commit and pull request pages of Gitea, Forgejo and GitLab.

**In development.** It works in Gitea from 1.19, in Forgejo from 1.21 and in GitLab. See the [milestones](docs/milestones/README.md) and the [design](docs/DESIGN.md).

## Install in a forge

Three ways:

- **On the server**, for all users: follow the [install guide](docs/INSTALL.md). Copy a folder of files, and add one line to the forge's settings.
- **To try it first:** the [example](examples/gitea/README.md) starts a Gitea on your machine with Bluediff already in it.
- **In your browser**, without any change to the server: use the [extension](docs/EXTENSION.md) for Chrome and Firefox.

For a forge that is not in the list, see [how to add one](docs/ADAPTERS.md).

## Run the page

The same viewer also exists as a page where you drop one or two files.

```sh
docker compose up -d --build
```

Then open `http://localhost:8090`. Nothing else has to be installed, and files stay in your browser.

Only the machine itself can open that address. For another address, set `BLUEDIFF_ADDRESS`, or put your reverse proxy settings in `docker-compose.override.yml`, which git ignores. The container listens on port 8080.

**Published image.** On GitHub, [a workflow](.github/workflows/docker.yml) builds this page and publishes it as `ghcr.io/<owner>/<repository>`, for Intel/AMD and ARM: `main` for each push to the main branch, and `latest` with the version number for each tag such as `v0.1.0`.

## Build without Docker

You need Rust with the `wasm32-unknown-unknown` target, and Node 24.

```sh
(cd parser && cargo build --release --lib --target wasm32-unknown-unknown)
npm install
npm run build      # writes dist/ (the page), dist/forge/ (the files for a forge) and dist/extension/
npm run dev        # or: the page, reloaded on each change
```

## Test

```sh
(cd parser && cargo test --release)
npm run build && npx playwright test
tests/forges/run.sh gitea/gitea:28.5.0    # in a real forge, needs Docker
```

`run.sh` starts a forge in Docker, fills it with test repositories, runs the tests and removes it. It also takes GitLab images, S3 variants and the extension: see the top of [the script](tests/forges/run.sh).

## Folders

| Folder | Content |
| --- | --- |
| [parser/](parser/README.md) | Reads `.uasset` files. Rust, compiled to WebAssembly |
| [src/parser/](src/parser) | Runs the parser in a web worker, with time and size limits |
| [src/diff/](src/diff) | Compares two versions |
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

Two folders hold work by others, under their own licenses: [parser/vendor/](parser/vendor) (MIT-0) and [parser/tests/assets/](parser/tests/assets/NOTICE.md) (test Blueprints, mostly MIT and Apache-2.0).
