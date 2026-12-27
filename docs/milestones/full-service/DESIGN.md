> **Superseded on December 27, 2026.** This is the first design, for a complete service. The current design is [docs/DESIGN.md](../../DESIGN.md).

# Bluediff — design specification

Dec 9, 2026 · @Arthur

Bluediff is a self-hosted web service that renders Unreal Engine assets (Blueprint graphs first) and their differences between two git revisions, for embedding in pull request views on Gitea and Forgejo. This spec covers v0, the first release, shipped as a beta.

## Purpose and scope

Git shows a changed `.uasset` as "binary file changed", so Blueprint changes cannot be reviewed in a pull request. Bluediff fixes that by parsing the asset files itself, without Unreal Engine, and rendering them as web pages that other tools embed.

**Goals**

- Render a supported asset at a given git revision, as a standalone page that can be embedded in an iframe.
- Render the difference between two revisions of one file (per-file view).
- Render all changes of a pull request on one page (whole-PR view), reached from a commit status link posted on the PR.
- Work without Unreal Engine. An optional Unreal agent, run by any CI, sends extra data that improves the renders (real node titles, pin names, project C++ symbols).
- Fetch sources from git forges through configured adapters: Gitea and Forgejo first, GitHub and others later.

**Non-goals**

- Hiding or filtering files. A pull request shows every file it changes; Bluediff only adds previews for the ones it supports.
- Editing or merging assets.
- Shipping forge integrations. Browser extensions, reverse proxies and forge forks are left to others; Bluediff makes them easy through a stable embed contract. The one exception is an optional `footer.tmpl` loader script that the service serves itself.

**How to use this spec**

This document is meant as the prompt for the session that implements Bluediff. Treat every decision in it as settled unless it is listed under Open questions. Build in the order given under Delivery phases, and confirm each open question with the owner before the phase that needs it.

## Architecture

&#91;embedded content: BP Render architecture · service components, forge, agent, consumers\]

The forge provides repositories, pull request data and login. The service fetches changed files, parses them without Unreal Engine, enriches them with symbol packs when available, and serves embeddable views. The CI agent and every consumer on the right are optional.

## Tech stack

Go for the service, TypeScript for everything that runs in the browser, C++ for the Unreal plugin, PostgreSQL for storage.

| Part | Choice | Why |
| --- | --- | --- |
| Service | Go, one static binary | Small container image, simple self-hosting; goroutines suit polling and fetching many files; built-in fuzzing (`go test -fuzz`) for the untrusted-input parser |
| HTTP | Standard `net/http` (Go 1.22+ routing) | Enough for the API; no framework |
| Database | PostgreSQL with `pgx`, typed queries with `sqlc`, migrations with `goose` | Owner's preferred database; typed SQL without an ORM |
| Background jobs | River (job queue stored in PostgreSQL) | Polling, fetching, parsing and re-enrichment without adding Redis |
| OAuth, logs, metrics | `golang.org/x/oauth2`, `log/slog`, Prometheus client | Standard Go libraries |
| Fetching | Plain HTTP: Gitea/Forgejo `media` endpoint (returns LFS content) and the Git LFS batch API | No `git` binary needed in v0 |
| Cache | Content-addressed files on a volume; metadata and size accounting in PostgreSQL | Cheap, easy to wipe and rebuild |
| Viewer, `embed.js`, forge loader | TypeScript built with Vite | Runs in the browser; `ueblueprint` is a JavaScript library |
| Viewer UI | Lit (web components), if `ueblueprint` is confirmed to use it | Same component model as the renderer; no React |
| Unreal plugin | C++ editor plugin, one codebase for 5.0 to 5.8 with `ENGINE_MAJOR_VERSION` / `ENGINE_MINOR_VERSION` guards | Runs inside `UnrealEditor-Cmd` |
| Agent wrapper scripts | `.sh` and `.bat` | Hide project versus plugin repositories from CI |
| Agent dump format | Gzipped JSON with a schema version | Easy to write from C++, easy to debug |

**How the parts connect**

- The Go service parses assets into the normalized model, joins symbol packs, computes the diff, and sends the viewer each graph in Unreal's copy-paste text format plus a JSON list of changes keyed by node GUID. The viewer renders with `ueblueprint` and applies the highlights.
- The built viewer, `embed.js` and loader scripts are bundled into the Go binary with Go's `embed` package, so a release is one container image.
- `embed.js` stays tiny and has no dependencies, because other sites load it.
- One `loader.js` is built per supported forge version.

**Tests**

- Parser reference sets: for each engine version from 5.0 to 5.8, real assets with their Ctrl+C exports as expected output.
- Fuzzing of the parser in CI.
- Adapter tests against disposable Gitea and Forgejo containers.

**Alternatives considered**

- Rust: strongest choice for the parser alone, and would allow parsing in the browser through WebAssembly later. Rejected for v0 because the rest of the service (OAuth, polling, PostgreSQL, HTTP) is slower to build.
- TypeScript everywhere: one language, but weaker for binary parsing and long-running background jobs on Node.

## Supported assets and versions

Each asset type has its own parser and renderer. A file is either fully handled or not handled at all: an unhandled file is never parsed further, cached or compared.

| Asset type | Behaviour | Phase |
| --- | --- | --- |
| Blueprint graphs (Blueprint classes, function libraries, macro libraries, interfaces) | Graph render and graph diff | v0 |
| Blueprint class defaults and components | Property table and property diff | v0 |
| Data tables, data assets, structs, enums | Table or property diff | Later |
| Material graphs | Graph render and diff | Later |
| Animation Blueprints (anim graph, state machines) | Graph render and diff | Later |
| Widget Blueprints (designer tree) | Tree render and diff | Later |
| Textures | Before/after image compare, on demand only, never cached | Later |
| Maps (`.umap`), World Partition external actors, anything else | Not handled | — |

**Rules**

- Decide support from the package header alone: the asset class (from the export table) and the engine version it was saved with. Reject unsupported files before any heavy work.
- Files above a configurable size limit are not handled. Broken or unparseable files are not handled either; a parse failure is reported as "no preview", never as an error page.
- v0 supports Unreal Engine 5.0 to 5.8. A file saved with a newer version is parsed as 5.8; if that fails, it is shown as "saved with 5.x, not supported". Support for newer versions is added by updating the service.
- Unhandled files still appear in the whole-PR view, marked "no preview", with a link to the forge's own diff for that file.

## Forge adapters

v0 supports Gitea and Forgejo. Forgejo is a fork of Gitea, so they share one adapter with a small per-flavour layer for the points where they have diverged. GitHub comes later; keep the adapter interface small so it fits without changing the core.

**Adapter interface**

- Pull request info: number, base branch, head commit, merge base.
- List the files changed in a pull request.
- Post or update a commit status, with a link to the whole-PR view.
- Receive webhooks (optional, see below).
- OAuth login with the forge (see Embedding and access control).
- Report the forge's version, used by the optional page integration.

File contents do not go through the adapter; see Fetching and caching.

**Discovering changes: polling first, webhooks optional**

- The service discovers every repository its forge service account can read, and polls each one at a configurable interval, like most CI systems: list open pull requests, compare each head commit with the last one seen, and process the new ones.
- A webhook, when configured, only triggers an immediate poll of that repository. There is one code path; a missed webhook costs at most one polling interval.
- Spread polls over time per repository, with a configurable interval per forge, so a large instance is not flooded with API calls.
- Webhook requests must be verified with the configured secret.

**Commit status**

For each new head commit that touches at least one `.uasset`, the service posts a commit status whose link opens the whole-PR view, using a signed link (see Embedding and access control). The service needs one forge service account per forge, with read access to the repositories and permission to write commit statuses.

**Comparison base**

All diffs of a pull request are computed between the merge base and the head commit, never against the current tip of the target branch, so the diff only shows what the pull request changes.

## Fetching and caching

**Fetching**

Use whatever works best per forge; the implementation picks. Constraints:

- Assets are usually stored in Git LFS. Fetching must return the real file, not the LFS pointer. The two standard routes that work on every forge are git itself (partial clone or direct blob reads) and the Git LFS batch API (objects by ID); forge-specific raw endpoints may be used where they are better.
- Fetch only what a request needs: the files changed in a pull request, at the merge base and the head.

**Cache layers**

| Layer | Key | Lifetime |
| --- | --- | --- |
| Raw file content | Content hash (LFS object ID or git blob ID) | Until evicted for space |
| Parse result | Content hash + parser version | Until evicted for space |
| Enriched render data | Content hash + symbol pack version | Until evicted for space |
| References (branch or PR → commit) | Repository + ref | Short; branches move |

- Content at a given hash never changes, so content layers need no invalidation, only eviction.
- Each layer has its own size budget, so a burst of large files cannot evict cheap parse results.
- Files that are not handled (unsupported type, over the size limit, broken) are never cached.
- On-demand texture compares are never cached.

## Parser: reading `.uasset` without the engine

The service reads editor (uncooked) `.uasset` files directly. Editor files store object properties as tagged properties, each with its name, type and size, so most data can be read without knowing class layouts and unknown properties can be skipped.

**What to read**

1. Package header: engine version, custom versions, name table, import table, export table.
2. From the Blueprint export: its graph lists (event graphs, function graphs, macro graphs).
3. From each graph: its node list.
4. From each node (tagged properties): node class (from the export's class import, e.g. `K2Node_CallFunction`), `NodeGuid`, `NodePosX`, `NodePosY`, comment, and the referenced member (`FunctionReference`, `VariableReference`, `EventReference`: `MemberParent`, `MemberName`).
5. From each node, after its tagged properties: the pin block. Pins are not tagged properties; nodes write them with custom binary serialization (`UEdGraphPin`, see `EdGraphPin.cpp` for each supported engine version). Per pin: pin ID, name, direction, pin type (category, subcategory, subcategory object, container type, reference flag), default value, default object, default text, `LinkedTo` (owning node and pin ID of each link), hidden flag. The `FText` fields are the trickiest part.
6. Class defaults and components: tagged properties of the class default object and of the component template exports.
7. The import table, kept for dependency tracking (which `/Script/<Module>` each asset uses).

**Output**

A normalized, engine-independent model: graphs → nodes (GUID, class, member, position, comment, pins) → pins (ID, name, direction, type, default, links, hidden), plus class defaults, components and imports. The renderer and the diff work only on this model.

**Robustness**

- Treat every file as untrusted input: bounds-check all reads, cap counts, string lengths and recursion depth.
- A parse failure marks the file "not handled" and never crashes the process.
- Parsing is versioned per supported engine version. The parser version is part of the parse cache key.

**Testing**

The editor gives a perfect test reference: select all nodes of a graph, press Ctrl+C, and the clipboard holds Unreal's text export of those nodes. Keep a test set of real assets per supported engine version, each with its exported text, and compare the parser's output against it. Run this test set whenever a new engine version is added.

## Unreal agent plugin and symbol packs

Without the agent, renders use class and member names (`K2_SetActorLocation` prettified to "Set Actor Location"). The agent adds what only the engine knows: real node titles, pin display names, categories, tooltips, and the symbols of the project's own C++ modules. The agent sends raw data; all interpretation happens in the service.

**Symbol packs**

- **Engine symbol pack:** symbols for engine classes, functions, structs, enums and K2 node types for one engine version. The same for everyone, so the service maintainers generate it once per supported engine version (5.0 to 5.8) (by running the plugin on an empty project) and ship it with the service. Engine nodes render well even with no agent.
- **Project symbol pack:** the same data for the project's own C++ modules and plugins. Only this part needs the project built. Uploaded by the agent, keyed by repository and commit.
- The renderer joins the parsed graph with the available packs. Missing data falls back to class and member names.

**The plugin**

- Installed in the engine's `Plugins` folder on the build agent only. Projects are not modified and developers never see it.
- `"EnabledByDefault": true` in the `.uplugin`, so it loads without the project listing it. Editor-only module type, so it can never end up in a packaged game.
- Shipped prebuilt per supported engine version and platform (built with `RunUAT BuildPlugin -Package=…`) for launcher installs. Source-built engines compile it with the engine.
- Freeze the plugin name and dump format version early; old plugin versions will be running on agents.

**One command for any CI**

Setup must be as simple as possible: any CI service runs one command, with no further processing. The command is a wrapper script shipped with the plugin; it runs the BluediffDump commandlet and works for both project and plugin repositories (see Project and plugin repositories below).

```sh
$UE_ROOT/Engine/Plugins/Bluediff/Scripts/bluediff-dump.sh Game.uproject --commit $SHA --server https://bluediff.example.eu
```

- The upload token is read from an environment variable (for example `BLUEDIFF_TOKEN`). Tokens are created in the service with one of three scopes: a single repository, an organization (all its repositories), or a whole forge instance. A token only allows uploading agent data, and only for repositories within its scope.
- The commandlet uploads its own output; CI does not handle files.
- The dump is raw and versioned: plugin version, engine version, project, commit, the reflection data of loaded native classes, functions, properties, structs and enums with their metadata (display name, category, tooltip, compact title), and the editor's node text export for the assets the service asks for.

**Per commit, only when needed**

- The agent runs per commit, not per pull request.
- `GET /api/agent/needed?repo=…&commit=…` tells CI whether a run is useful. The service already knows the changed files, so it answers "skip" when no C++ source, `.Build.cs` or plugin file changed since the last dump. CI can then skip the editor build entirely. Calling this check is optional; always running is also valid.

**Project and plugin repositories**

`UnrealEditor-Cmd` needs a `.uproject`, but a repository can also hold a single Unreal plugin. The Bluediff plugin therefore ships wrapper scripts (`.sh` and `.bat`) next to itself in the engine folder, and CI calls the script instead of the commandlet:

```sh
$UE_ROOT/Engine/Plugins/Bluediff/Scripts/bluediff-dump.sh <path to .uproject or .uplugin> --commit $SHA --server https://bluediff.example.eu
```

- Given a `.uproject`: run the `BluediffDump` commandlet on it directly.
- Given a `.uplugin`:
  1. If the plugin has C++ modules, build it with `RunUAT BuildPlugin -Plugin=<path> -Package=<temp dir>`.
  2. Create a minimal temporary host project whose `.uproject` enables the plugin and the plugins it depends on (from the `.uplugin`'s `Plugins` list), with the built plugin linked into its `Plugins/` folder.
  3. Run the `BluediffDump` commandlet on the host project.
- The script can call the "is a run needed" endpoint itself, so always calling it from CI stays cheap.
- Engine and marketplace plugins that the plugin depends on must already be installed on the agent's engine.

On the service side:

- Detect the repository kind from a `.uproject` or a `.uplugin` at the repository root.
- In a plugin repository, `Content/` maps to `/<PluginName>/…` package paths instead of `/Game/…`; the parser needs this to resolve imports and links between assets.
- The plugin's own C++ modules form a project symbol pack like any project's, and invalidation works the same way.

**Invalidation is the service's job**

Each parsed asset lists the native modules it imports (`/Script/<Module>`), read without the engine. When a new project symbol pack arrives, the service re-enriches every cached render whose asset imports a changed module. The agent never needs to know about dependencies.

**Commits with no dump**

Use the closest earlier commit on the same branch that has a project symbol pack, and label the render "symbols from `abc123`". With none at all, use the engine pack only.

## Rendering and diff

**Node rendering**

- Title: from the symbol packs when available, otherwise the prettified class and member name.
- Header colour from a lookup on the node class (events, function calls, pure functions, variables, macros, flow control). This is a style table, not knowledge of what nodes do.
- Pins: inputs on the left, outputs on the right; exec and data pins told apart by pin category, coloured by type. Hidden pins are not drawn.
- Wires drawn from `LinkedTo`. Node sizes are not stored in the file (except comment boxes), so compute them from title and pin count.
- Comment boxes drawn behind their nodes.
- Renderer: convert the normalized model back to Unreal's copy-paste text format and render it with the open-source `ueblueprint` web library, which draws graphs close to the editor's look from that text. Use it if it covers every need (read-only display, highlighting nodes by GUID for the diff, all supported engine versions, an acceptable license); otherwise write a custom SVG renderer from the same model. Check this at the start of phase 3.

**Diff**

- Match graphs by name, nodes by `NodeGuid`, pins by pin ID.
- Node states: added, removed, moved, changed (pin default value, links, member, comment). Colours: green added, red removed, amber changed; moved-only nodes styled more quietly.
- Alongside the graph, a text list of changes ("Added Print String in EventGraph", "Default of Duration changed 1.0 → 2.0"), each entry jumping to its node.
- Class defaults and components: before/after property table.
- View modes: side by side, and overlay (one graph, changes highlighted).

**Per-file view**

One file, two revisions. The main unit for embedding: used by injected previews in the forge's Files changed tab.

**Whole-PR view**

Opened from the commit status link. Lists every file changed by the pull request, never filtered: supported files with their preview, others marked "no preview" with a link to the forge's diff. The list is paginated and previews render lazily as they scroll into view, so a pull request with thousands of files still opens quickly. Each entry shows its status: rendered, partial (parsed without symbols), not supported.

## Embedding and access control

The main way Bluediff is used is as components embedded in other web pages: a browser extension, a script injected into the forge, or a forked forge. The service provides the components and a small loader; integrations only find where to place them.

**Embed contract**

- **Iframes are the product.** Each view is a page at a stable URL. Iframes keep the service's styles separate from the host page and keep the service's login cookie on its own domain.
- **`embed.js` loader**, served by the service:

  ```js
  Bluediff.mount(element, { forge: "gitea-main", repo: "team/game", base, head, path });
  ```

  It creates the iframe, resizes it to its content, opens the connect popup when needed, and reports events.
- **`postMessage` protocol, versioned:** `resize`, `loaded`, `unsupported`, `needs-auth`, `node-clicked`.
- **`frame-ancestors` CSP:** an allowlist built from the configured forges and any extra origins in configuration.
- **JSON API** next to the views, for integrations that want to draw their own UI.

**Access control**

Goal: forge users never need a separate account on Bluediff.

| Case | How access is checked |
| --- | --- |
| Public repository | No check |
| Whole-PR view from the commit status link | Signed link: the service signs forge, repository, commits and an expiry with an HMAC when it posts the status. No login. Anyone who can see the PR can already read the repository. |
| Embedded previews of private repositories | OAuth login with the forge itself (Gitea and Forgejo are OAuth2 providers). After the user approves once, later logins need no prompt. |

OAuth details:

- Forge login and consent pages refuse to load inside iframes. The iframe therefore shows a "Connect" button that opens a popup; the popup completes the OAuth flow and closes. One click, once.
- Host the service on the same parent domain as the forge (`git.example.eu` and `bluediff.example.eu`). Its session cookie is then same-site inside the iframe, which avoids most browsers' blocking of cross-site cookies in frames.
- Long-lived session. After login, check the user's read access to each repository through the forge API, and cache the answer for a few minutes.

## Optional forge page integration

The service serves an optional script that adds preview buttons to the Files changed tab of Gitea and Forgejo pull requests. It is the only forge-specific front-end code the service maintains, and it exists only to make integration easier.

**Installation is manual and documented, with no installer.** An admin adds this block to `<custom folder>/templates/custom/footer.tmpl` (for example `data/gitea/templates/custom/footer.tmpl` with the official Docker image) and restarts the forge:

```html
<!-- bluediff:begin -->
<script async src="https://bluediff.example.eu/integrations/loader.js"></script>
<!-- bluediff:end -->
```

The full admin guide is the separate page "Gitea and Forgejo pull request integration".

**Loader requirements**

- Load asynchronously; never delay the forge page. Short timeouts on every call to the service. If the service is down, the page simply has no previews.
- Read the forge version from `/api/v1/version` and load the script built for that forge and version. On an unknown version, do nothing rather than risk breaking the page.
- On pull request Files changed pages only: find `.uasset` entries (watching for content that loads later), add a preview button to each supported one, and open the per-file view through `embed.js`.
- Keep DOM selectors to a minimum and isolated per forge version; they break on forge upgrades.
- The script runs with the user's forge session on every page. Document that whoever controls the service effectively controls forge accounts.

## HTTP API and URL contract

URLs are built from values any integration already knows. `{forge}` is the name of a configured forge, `{owner}/{repo}` the repository. Revisions are commit SHAs; a branch name is accepted but resolved and redirected to its SHA, so final URLs are cacheable. The paths below are a proposal; their shape, not their exact spelling, is the contract to keep stable once published.

| Method and path | Purpose | Access |
| --- | --- | --- |
| `GET /v/{forge}/{owner}/{repo}/file?rev=…&path=…` | Embeddable render of one file at one revision | Session or public |
| `GET /v/{forge}/{owner}/{repo}/diff?base=…&head=…&path=…` | Embeddable per-file diff | Session or public |
| `GET /v/{forge}/{owner}/{repo}/pulls/{n}` | Whole-PR view | Signed link, session or public |
| `GET /v/{forge}/{owner}/{repo}/texture?base=…&head=…&path=…` | On-demand texture compare (later phase) | Session or public |
| `GET /api/{forge}/{owner}/{repo}/model?rev=…&path=…` | Normalized model of one file, JSON | Session or public |
| `GET /api/{forge}/{owner}/{repo}/diff?base=…&head=…&path=…` | Diff result, JSON | Session or public |
| `GET /api/{forge}/{owner}/{repo}/pulls/{n}` | Changed files of a PR with their support status, JSON | Session or public |
| `GET /api/agent/needed?repo=…&commit=…` | Whether an agent run is useful for this commit | Agent token |
| `POST /api/agent/dump` | Upload of an agent dump | Agent token |
| `POST /hooks/{forge}` | Forge webhook; triggers an immediate poll | Webhook secret |
| `GET /auth/{forge}/login`, `/auth/{forge}/callback`, `POST /auth/logout` | OAuth popup flow with the forge | — |
| `GET /embed.js` | Embed loader | Public |
| `GET /integrations/loader.js` | Optional forge page loader | Public |
| `GET /healthz`, `GET /metrics` | Health and metrics | Internal |

JSON responses and the `postMessage` protocol carry a version field. Errors use one JSON shape with a stable code, including `unsupported_type`, `unsupported_engine_version`, `too_large`, `parse_failed`, `needs_auth` and `forbidden`.

## Security requirements

- Never serve private repository content without a valid signed link or a session whose user can read that repository. A service token must never grant access to users who lack it.
- Signed links: HMAC over every parameter that selects content, with an expiry; the signing key comes from configuration and can be rotated.
- Parser hardening: every uploaded or fetched file is untrusted (bounds checks, limits on sizes, counts and recursion, a timeout per parse).
- Agent tokens: scoped to a repository, an organization or a whole forge instance; upload only, limited to repositories in their scope, revocable. The service checks the scope on every upload. Agent dumps are untrusted input too and are validated against the dump format version.
- Webhooks: verify the signature with the configured secret; ignore unknown repositories.
- Forge service accounts: least privilege (read repositories, write commit statuses). Their tokens come from configuration or secrets, never from the database in plain text.
- `frame-ancestors` allowlist on every embeddable page.
- The optional forge page loader runs with forge users' sessions; operate the service with the same care as the forge, and say so in the admin documentation.

## Deployment and configuration

- One container image, deployed with Docker Compose behind the existing reverse proxy, on its own subdomain under the forge's parent domain (for example `bluediff.example.eu` next to `git.example.eu`).
- Two kinds of storage: a PostgreSQL database (forges, repositories, last seen commits, posted statuses, agent tokens, symbol pack index), and a cache volume. The database must be backed up; the cache can be deleted at any time and is rebuilt on demand.
- Engine symbol packs ship inside the image, one per supported engine version.
- No change to the forge is required. The forge page integration is optional (see Optional forge page integration).

**Configuration**

| Setting | Scope |
| --- | --- |
| Public base URL | Service |
| Link signing key | Service |
| Cache size budgets per layer, file size limit | Service |
| Extra allowed `frame-ancestors` origins | Service |
| Name, kind (`gitea` or `forgejo`), public URL, internal URL | Per forge |
| Service account token | Per forge |
| OAuth client ID and secret | Per forge |
| Polling interval, webhook secret | Per forge |
| None for repositories: every repository the service account can read is watched | Per forge |

Secrets are read from environment variables or files, never stored in plain text in the database.

## Delivery phases

Each phase ends with something usable and testable. Phase 1 is the riskiest; it decides whether the engine-free approach holds.

1. **Parser core.** Package header, name, import and export tables, tagged properties; Blueprint graphs and nodes with positions and members, no pins yet. Test set of real assets with their Ctrl+C exports. Done when node lists and positions match the exports.
2. **Pins and links.** The pin block, including `FText`. Done when pins, defaults and links match the exports on the whole test set.
3. **Renderer and diff on local files.** Normalized model, node rendering, GUID-based diff, change list, per-file view fed from local files through a development endpoint.
4. **Gitea and Forgejo.** Adapter, fetching with LFS, cache layers, polling and optional webhooks, commit status with signed link, whole-PR view.
5. **Symbol packs and Unreal plugin.** Engine packs for the supported versions, the plugin and its single command, agent endpoints, dependency-based invalidation, fallback to earlier commits.
6. **Embedding.** `embed.js`, the `postMessage` protocol, `frame-ancestors`, OAuth popup login, the JSON API.
7. **Optional forge page loader** and its admin documentation.
8. **Later:** class defaults polish, data tables and data assets, materials, animation and widget Blueprints, on-demand textures, GitHub adapter.

## Open questions

- Signed link lifetime, and what an expired link does: re-sign on request, or fall back to OAuth login.
- Exact agent dump format and how the service tells the agent which assets to export node text for.
- auto bibary merge for knows formats with given deterministic algorithms. Or possibility to quickly fix binary merge conflict
- Integration with perforce

