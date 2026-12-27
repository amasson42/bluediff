# 8. Later

Work planned after v0. The spec does not set an order. Split an item into its own milestone file when it starts.

**Spec:** [Supported assets and versions](DESIGN.md#supported-assets-and-versions) · [Delivery phases](DESIGN.md#delivery-phases)

## New asset types

- [ ] Data tables, data assets, structs and enums: table or property diff
- [ ] Material graphs: render and diff
- [ ] Animation Blueprints (anim graph, state machines): render and diff
- [ ] Widget Blueprints (designer tree): tree render and diff
- [ ] Textures: before/after compare at the `/texture` URL, on demand only, never cached

Each new type needs *(added)*:

- its class added to the support check
- a parser, with fuzzing
- real test assets for each engine version, with a reference to compare against
- a renderer and a diff
- the JSON API and the whole-PR view updated

## Improvements

- [ ] Class defaults polish
- [ ] Any UE5 version after 5.8: test assets, parser, plugin build, engine pack. UE6 will not include Blueprints

## Other forges

- [ ] GitHub adapter
- [ ] Other forges, as needed

## Ideas to decide on

These are open questions in the spec, not planned work.

- **Automatic merge of binary assets, or a quick way to fix binary conflicts.** The spec currently lists editing and merging assets as a non-goal, so this would change the scope.
- **Perforce.** The service is built around git commits, merge bases and LFS, so this would probably take more than a new adapter.
