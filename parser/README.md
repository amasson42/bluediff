# Bluediff parser

Reads a Blueprint, a material, a data table or a data asset from memory and returns its graphs, widgets and tables as JSON. The format is in [src/model.rs](src/model.rs).

```sh
cargo test --release                                      # all tests
BLUEDIFF_ASSETS=/my/blueprints cargo test --release       # also checks your own files; nothing is copied
BLUEDIFF_FUZZ_SECONDS=600 cargo test --release            # searches longer for crashes on damaged files
cargo run --release --bin inspect -- File.uasset          # one summary line per file, --json for the model, --raw for all that the file holds
```

**Compare with Unreal itself.** In the editor, open a graph of a test Blueprint, select everything (Ctrl+A), copy (Ctrl+C), and paste into `tests/assets/<name of the Blueprint>.txt`. For several graphs, use `<name>.<anything>.txt`. `cargo test` then compares every node and pin.

If cargo runs in a container, the folder must be visible in it, and variables are passed with `--config 'env.BLUEDIFF_ASSETS="/workspace/…"'`.

The code that reads Unreal's format is [rust-uasset](vendor/rust-uasset/BLUEDIFF.md). The test files and their licenses are listed in [tests/assets/NOTICE.md](tests/assets/NOTICE.md).
