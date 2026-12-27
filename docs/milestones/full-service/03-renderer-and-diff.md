# 3. Renderer and diff on local files

Turn parsed files into the normalized model, compare two versions of a file, and show the result in a browser. Files come from the local disk; no forge yet.

**Done when (proposed):** two local versions of a Blueprint open as a diff in the browser, side by side and as an overlay, for every engine version in the test set, and the change list matches the edits that were made.

**Spec:** [Rendering and diff](DESIGN.md#rendering-and-diff) · [How the parts connect](DESIGN.md#tech-stack)

## Decide first

- [ ] **Are class defaults and components part of this milestone?** The spec lists them as v0, but no v0 phase includes them; phase 8 only mentions "class defaults polish". They are placed here because the normalized model contains them.

## Tasks

### Choose the renderer (do this first)

Already checked in December 2026 for [`ueblueprint`](https://github.com/barsdeveloper/ueblueprint) 3.1.0:

- MIT license, and it uses Lit 3, so Lit is confirmed for the viewer.
- Its README says the author does not plan to develop it further.
- It is built for editing. No read-only setting was found in its code or README.

Still to do:

- [ ] Test it with nodes from every supported engine version
- [ ] Test highlighting nodes by GUID, and blocking edits (moving, deleting, pasting, linking)
- [ ] Choose: keep a fork of `ueblueprint`, or write a custom SVG renderer from the same model

### Normalized model

- [ ] Engine-independent model: graphs, nodes, pins, class defaults, components, imports
- [ ] Read class defaults from the class default object, and components from their template exports
- [ ] List the `/Script/<Module>` imports of each asset (used in milestone 5)
- [ ] JSON form of the model, with a version field
- [ ] Convert the model back to Unreal's copy-paste text, tested against the Ctrl+C exports

### Node display

If `ueblueprint` is used, some of these only need checking.

- [ ] Titles from prettified names (`K2_SetActorLocation` becomes "Set Actor Location")
- [ ] Header colours from a table of node classes
- [ ] Inputs on the left, outputs on the right, coloured by type, hidden pins left out
- [ ] Wires from `LinkedTo`
- [ ] Node sizes computed from title and pin count; comment boxes at their stored size, behind the nodes

### Diff

- [ ] Match graphs by name, nodes by `NodeGuid`, pins by pin ID
- [ ] Node states: added, removed, moved, changed (default value, links, member, comment)
- [ ] Whole graphs added or removed, and files that exist on one side only *(added)*
- [ ] Text list of changes, such as "Default of Duration changed 1.0 → 2.0"
- [ ] Before/after comparison of class defaults and components
- [ ] JSON form of the diff, with a version field
- [ ] Test pairs: Blueprints with known edits and the expected diff

### Viewer

- [ ] TypeScript project built with Vite and bundled into the Go binary
- [ ] Page for one file at one revision
- [ ] Page for a per-file diff: side by side and overlay
- [ ] Colours: green added, red removed, amber changed, quieter style for moved
- [ ] Change list where each entry jumps to its node
- [ ] Property tables for class defaults and components
- [ ] Way to switch between the graphs of a Blueprint *(added)*
- [ ] "No preview" message for files that are not handled
- [ ] Escape every name, comment and text that comes from an asset, since files are untrusted *(added)*
- [ ] Development endpoint that reads local files, unavailable in release builds
