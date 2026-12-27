# Bluediff

Shows Unreal Engine Blueprint diffs as graphs, inside the commit and pull request pages of Gitea, Forgejo and other self-hosted git forges.

**In development.** Today, a page compares two versions of a Blueprint and draws the difference as a graph. The forge integration comes next: see the [milestones](docs/milestones/README.md) and the [design](docs/DESIGN.md).

## Run the page

```sh
docker compose up -d --build
```

Then open `http://localhost:8090`. Nothing else has to be installed, and files stay in your browser.

Only the machine itself can open that address. For another address, set `BLUEDIFF_ADDRESS`, or put your reverse proxy settings in `docker-compose.override.yml`, which git ignores. The container listens on port 8080.

Inside a forge, Bluediff needs no server of its own: the forge serves its files.

## Build without Docker

You need Rust with the `wasm32-unknown-unknown` target, and Node 24.

```sh
(cd parser && cargo build --release --lib --target wasm32-unknown-unknown)
npm install
npm run build      # writes dist/
npm run dev        # or: the page, reloaded on each change
```

## Test

```sh
(cd parser && cargo test --release)
npm run build && npx playwright test
```

## Folders

| Folder | Content |
| --- | --- |
| [parser/](parser/README.md) | Reads `.uasset` files. Rust, compiled to WebAssembly |
| [src/parser/](src/parser) | Runs the parser in a web worker, with time and size limits |
| [src/diff/](src/diff) | Compares two versions |
| [src/viewer/](src/viewer) | Draws the graphs and the changes |
| [src/page/](src/page) | The standalone page, with the report |
| [tests/](tests) | Tests of the comparison (`unit`) and of the page in three browsers |
