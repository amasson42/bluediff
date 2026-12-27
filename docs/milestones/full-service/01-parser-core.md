# 1. Parser core

Read editor `.uasset` files without Unreal Engine, down to the list of graphs and nodes. No pins yet. This is the riskiest milestone: it decides whether the engine-free approach holds.

**Done when:** node lists and positions match the Ctrl+C exports for every asset in the test set.

**Spec:** [Parser](DESIGN.md#parser-reading-uasset-without-the-engine) · [Supported assets and versions](DESIGN.md#supported-assets-and-versions) · [Tech stack](DESIGN.md#tech-stack)

## Needed from the owner

- [ ] Real Blueprints saved with each engine version from 5.0 to 5.8, covering classes, function libraries, macro libraries and interfaces
- [ ] The Ctrl+C text of every graph in those Blueprints (only the Unreal editor can produce it)
- [ ] Permission to commit those assets here, if they come from a private project *(added)*
- [ ] Access to the Unreal Engine source for 5.0 to 5.8, to check the file format *(added)*

## Tasks

### Look at existing parsers first *(added)*

- [ ] Try [bplens](https://pypi.org/project/bplens/) on your own assets. Release 0.2.0 is MIT-licensed; later versions use a custom license. It is a Python tool that reads Blueprint `.uasset` files from UE 4.19 to 5.8 without the engine and can print nodes, pins and wires as JSON
- [ ] Decide how to use it: as a reference for the Go parser, as a second check in the tests, or not at all

### Project setup *(added)*

- [ ] Go module and repository layout
- [ ] CI that builds, runs the tests and runs a short fuzzing pass
- [ ] Small command-line tool that parses one file and prints the result as JSON

### Package

- [ ] Binary reader that bounds-checks every read and caps counts, string lengths and recursion depth
- [ ] Package header: engine version and custom versions
- [ ] Name table, import table and export table
- [ ] Support check from the header alone (asset class and engine version), before any heavy work
- [ ] Files newer than 5.8: parse as 5.8, and if that fails report "saved with 5.x, not supported"
- [ ] Tagged property reader that skips unknown properties by their size
- [ ] Check in the engine source how the property tag layout changes between 5.0 and 5.8, and handle each form *(added)*
- [ ] Parsing separated per engine version, with a parser version number for the cache key

### Graphs and nodes

- [ ] Event, function and macro graph lists from the Blueprint export
- [ ] Graphs nested inside collapsed nodes, which the spec does not mention *(added)*
- [ ] Node list of each graph
- [ ] For each node: class, `NodeGuid`, `NodePosX`, `NodePosY`, comment
- [ ] Referenced member: `FunctionReference`, `VariableReference`, `EventReference` (`MemberParent`, `MemberName`)
- [ ] Default values for properties missing from the file, for example a position of 0 *(added)*

### Failures

- [ ] Separate results for unsupported type, unsupported engine version, too large and parse failed
- [ ] Configurable file size limit and a timeout per parse
- [ ] A broken file never crashes the process

### Tests

- [ ] Reader for the Ctrl+C text format, nodes only
- [ ] Automatic comparison of the parser's output with the exports, for each engine version
- [ ] Fuzz targets for the header, the tables and the tagged properties
- [ ] Short guide for adding a new engine version to the test set *(added)*

## Not in this milestone

Pins and links (milestone 2), class defaults and components (milestone 3).
