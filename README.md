# Bluediff

Shows Unreal Engine Blueprint diffs as graphs, inside the commit and pull request pages of Gitea, Forgejo and other self-hosted git forges.

**In development.** It works in Gitea from 1.19 and in Forgejo from 1.21. The drawn graphs have not been compared with the Unreal editor yet. See the [milestones](docs/milestones/README.md) and the [design](docs/DESIGN.md).

## Install in a forge

Follow the [install guide](docs/INSTALL.md): build the files, copy them into the forge's custom folder, add one line to a template.

## Run the page

The same viewer also exists as a page where you drop one or two files.

```sh
docker compose up -d --build
```

Then open `http://localhost:8090`. Nothing else has to be installed, and files stay in your browser.

Only the machine itself can open that address. For another address, set `BLUEDIFF_ADDRESS`, or put your reverse proxy settings in `docker-compose.override.yml`, which git ignores. The container listens on port 8080.

## Build without Docker

You need Rust with the `wasm32-unknown-unknown` target, and Node 24.

```sh
(cd parser && cargo build --release --lib --target wasm32-unknown-unknown)
npm install
npm run build      # writes dist/ (the page) and dist/forge/ (the files for a forge)
npm run dev        # or: the page, reloaded on each change
```

## Test

```sh
(cd parser && cargo test --release)
npm run build && npx playwright test
tests/forges/run.sh gitea/gitea:28.5.0    # in a real forge, needs Docker
```

`run.sh` starts a forge in Docker, fills it with test repositories, runs the tests and removes it. It also takes `s3`, `s3-direct`, `s3-refused` or `subpath` after the image: see the top of [the script](tests/forges/run.sh).

## Folders

| Folder | Content |
| --- | --- |
| [parser/](parser/README.md) | Reads `.uasset` files. Rust, compiled to WebAssembly |
| [src/parser/](src/parser) | Runs the parser in a web worker, with time and size limits |
| [src/diff/](src/diff) | Compares two versions |
| [src/viewer/](src/viewer) | Draws the graphs and the changes |
| [src/forge/](src/forge) | Adds the viewer to the forge's pages |
| [install/](install) | The line to add to the forge's template |
| [src/page/](src/page) | The standalone page, with the report |
| [tests/](tests) | Tests of the comparison (`unit`), of the page in three browsers, and in real forges (`forges`) |
