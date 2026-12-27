# Bluediff milestones

> **Set aside.** This is the plan for the full service described in the [first design](DESIGN.md). The current plan is [one level up](../README.md).

Task lists for building Bluediff, one file per delivery phase of the [design spec](DESIGN.md#delivery-phases). Build them in order. Each one ends with something usable and testable.

| # | Milestone | What you have at the end | Needs |
| --- | --- | --- | --- |
| 1 | [Parser core](01-parser-core.md) | Graphs, nodes and positions read from real `.uasset` files | — |
| 2 | [Pins and links](02-pins-and-links.md) | Complete graphs: pins, default values, links | 1 |
| 3 | [Renderer and diff](03-renderer-and-diff.md) | A Blueprint diff in the browser, from two local files | 2 |
| 4 | [Gitea and Forgejo](04-gitea-and-forgejo.md) | A status link on each pull request that opens the whole-PR view | 3 |
| 5 | [Symbol packs and Unreal plugin](05-symbol-packs-and-unreal-plugin.md) | Real node titles and pin names, including the project's own C++ | 4 |
| 6 | [Embedding](06-embedding.md) | Previews embedded in other pages, with forge login | 4 |
| 7 | [Forge page loader](07-forge-page-loader.md) | Preview buttons in the forge's Files changed tab (optional) | 6 |
| 8 | [Later](08-later.md) | More asset types, GitHub | v0 |

Milestones 1 to 7 make up v0, the beta.

## Decide first, before milestone 1

- [ ] **Is the project still worth building at this size?** Epic announced on November 20, 2026 that [Unreal Engine 6 will not include Blueprints](https://www.unrealengine.com/news/an-update-on-blueprints-and-the-path-to-ue6). UE5 projects keep them, with targeted updates and fixes from Epic. Bluediff therefore serves UE5 projects only. *Suggestion: ship a smaller v0 sooner, made of milestones 1 to 4, then 6. Build the Unreal plugin in milestone 5 only if users ask for it.*
- [ ] **Which engine versions come first?** *Suggestion: start with the ones your own projects use plus 5.8, then widen to the full 5.0 to 5.8 range.*

## How to use these files

- Tick a task when it is done and tested.
- **Decide first** lists questions the owner must answer before the milestone starts.
- *(added)* marks a task that is not in the spec but that the milestone needs.
- The spec gives "done when" criteria for milestones 1 and 2 only. The others are proposals.
- If a milestone and the spec disagree, the spec wins, except where **Decide first** has been answered.

## Before the v0 beta ships *(added)*

- [ ] "Done when" is met for milestones 1 to 6, and for 7 if it is part of the beta
- [ ] Every line of the [security requirements](DESIGN.md#security-requirements) checked against the code
- [ ] Container image published, with the engine symbol packs for 5.0 to 5.8 inside
- [ ] Install guide covers configuration, service account permissions, reverse proxy and database backup
- [ ] Tried on a real Unreal repository, on both Gitea and Forgejo
- [ ] URL paths, `postMessage` protocol and dump format frozen and versioned
