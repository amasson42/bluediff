# 1. Read Blueprints in the browser

**Done when:** for test Blueprints from every version from 5.0 to 5.9, a web page lists the graphs, nodes, pins, default values and links, and every link is found on both of its ends. This works in Chromium, Firefox and WebKit.

## Test the parser first

- [x] Run rust-uasset on the public Blueprints below and look for errors and missing nodes. 74 Blueprints were read, saved by 4.26 and by every version from 5.0 to 5.9: no unread bytes in graph nodes, no node outside a graph, and every link on both ends. Later, 187 more, saved by 5.0 to 5.4, with the same result
- [x] Decide between fixing it and porting bplens: rust-uasset is kept, with [small fixes](../../parser/vendor/rust-uasset/BLUEDIFF.md) in a copy inside this repository

## Test files

- [x] Empty Blueprints from uasset-reader-js, one per version from 5.0 to 5.9
- [x] Larger public Blueprints for 5.2, 5.3 and 5.5 to 5.9, with their [sources and licenses](../../parser/tests/assets/NOTICE.md)
- [x] Larger Blueprints for 5.0, 5.1 and 5.4 in the repository: 97, 90 and 192 nodes
- [x] Variables compared with the text that Unreal copies (66 variables, 5.9)
- [x] Nodes and pins compared with the text that Unreal copies with Ctrl+C: all 179 nodes and 580 pins of one Blueprint, 5.6. The pins of 2 of these nodes are left out, because they use an asset that was missing in the editor. The test reads any `.txt` file next to the Blueprint of the same name

## Build

- [x] Compile the parser to WebAssembly: 430 KB, 137 KB compressed
- [x] Run it in a web worker loaded from its own file. Gitea 28's security policy blocks WebAssembly in the page itself; a worker loaded from a file follows its own policy. It also keeps the page responsive
- [x] Output for each graph: node ID, class, title, position, size, comment, pins (ID, name, direction, type, default value, hidden), links
- [x] Include comment boxes, reroute nodes, and graphs inside collapsed nodes
- [x] Also output variables, components and class defaults
- [x] Clear result for a file that is not a Blueprint, is damaged, is packaged for a game, or comes from an unknown version

## Safety

- [x] Time and size limit per file; a file that hangs only stops its worker. Limits: 64 MB, 10 seconds, 1 GB of memory, and 4 files at a time
- [x] Fuzz the parser, since anyone who can push can submit a file. `cargo test` does it for 5 seconds; `BLUEDIFF_FUZZ_SECONDS` makes it longer
