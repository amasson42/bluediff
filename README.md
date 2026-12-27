# Bluediff

Shows Unreal Engine Blueprint diffs as graphs, inside the commit and pull request pages of Gitea, Forgejo and other self-hosted git forges.

**In development.** Today, a page lists what is inside a Blueprint: graphs, nodes, pins, default values and links. The graph diff and the forge integration come next: see the [milestones](docs/milestones/README.md) and the [design](docs/DESIGN.md).

## Build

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
| [src/page/](src/page) | The standalone page |
| [tests/](tests) | Browser tests |
