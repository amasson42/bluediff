# 1. Read Blueprints in the browser

**Done when:** for test Blueprints from every version from 5.0 to 5.9, a web page lists the graphs, nodes, pins, default values and links, and every link is found on both of its ends.

## Test the parser first

- [ ] Run rust-uasset on the public Blueprints below and look for errors and missing nodes
- [ ] If it fails on some versions, decide between fixing it and porting [bplens](https://pypi.org/project/bplens/) 0.2.0 (MIT for this release only) to TypeScript

## Test files

- [ ] Empty Blueprints from uasset-reader-js, one per version from 5.0 to 5.9
- [ ] Larger public Blueprints. The bplens tests include some for 5.0, 5.2, 5.5 and 5.8, with their licenses listed
- [ ] Larger Blueprints for 5.1, 5.3, 5.4, 5.6, 5.7 and 5.9, from open-source projects or made in an empty Unreal project
- [ ] For some of them, the text that Unreal copies with Ctrl+C, as the reference to compare with

## Build

- [ ] Compile the parser to WebAssembly
- [ ] Run it in a web worker loaded from its own file. Gitea 28's security policy blocks WebAssembly in the page itself; a worker loaded from a file follows its own policy. It also keeps the page responsive
- [ ] Output for each graph: node ID, class, title, position, size, comment, pins (ID, name, direction, type, default value, hidden), links
- [ ] Include comment boxes, reroute nodes, and graphs inside collapsed nodes
- [ ] Also output variables, components and class defaults
- [ ] Clear result for a file that is not a Blueprint, is damaged, or comes from an unknown version

## Safety

- [ ] Time and size limit per file; a file that hangs only stops its worker
- [ ] Fuzz the parser, since anyone who can push can submit a file
