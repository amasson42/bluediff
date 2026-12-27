# 5. Symbol packs and Unreal plugin

Add what only the engine knows: real node titles, pin names, categories, tooltips and the project's own C++ symbols. Engine symbols ship with the service. Project symbols come from an optional plugin that CI runs.

**Done when (proposed):** engine nodes show their real titles with no agent at all. After one CI run, nodes from the project's C++ do too, and affected cached renders update by themselves. Tested on one project repository and one plugin repository.

**Spec:** [Unreal agent plugin and symbol packs](DESIGN.md#unreal-agent-plugin-and-symbol-packs)

## Needed from the owner

- [ ] Machines with Unreal Engine 5.0 to 5.8, to build the plugin and generate the engine packs *(added)*
- [ ] List of platforms to ship prebuilt plugins for *(added)*

## Decide first

- [ ] **What is the exact dump format, and how does the service ask for the assets whose node text it wants?** Open question in the spec.
- [ ] **Do Blueprint-only commits need an agent run?** The "is a run needed" check answers "skip" when no C++ or plugin file changed, so node text would never be exported for those commits.
- [ ] **How does the agent say which repository it is running for?** The command only passes a commit and a server, but an organization or forge-wide token covers many repositories. *Suggestion: add a `--repo` option, read from the git remote by default.*
- [ ] **Where are project symbol packs stored?** The spec says the cache volume can be deleted at any time, but an uploaded pack cannot be rebuilt without running CI again. *Suggestion: keep packs in PostgreSQL or on a separate volume that is backed up.*
- [ ] **Should the enriched cache key include the parser version?** The spec's key is content hash + symbol pack version, so a parser fix would leave old renders in the cache. *Suggestion: add it.*
- [ ] **Does Epic's license allow shipping engine names and tooltips inside the image?** Check before publishing the engine packs.

## Tasks

### Dump format

- [ ] Gzipped JSON with a schema version, holding the data the spec lists
- [ ] Validation in the service, including a limit on the decompressed size
- [ ] Freeze the plugin name and the format version

### Plugin

- [ ] Editor-only C++ plugin, enabled by default, one codebase for 5.0 to 5.8
- [ ] `BluediffDump` commandlet that collects classes, functions, properties, structs and enums with their metadata, plus K2 node types
- [ ] Node text export for the assets the service asks for
- [ ] Upload from the commandlet, with the token read from the environment and never logged
- [ ] Clear messages and exit codes for CI *(added)*
- [ ] Prebuilt packages per engine version and platform; also compiles with a source-built engine

### Wrapper scripts

- [ ] `bluediff-dump.sh` and `bluediff-dump.bat` with the same behaviour
- [ ] `.uproject`: run the commandlet directly
- [ ] `.uplugin`: build it if it has C++, create a temporary host project, run the commandlet there
- [ ] Optional "is a run needed" call before doing any work
- [ ] Example CI configuration *(added)*

### Engine packs

- [ ] Generate one pack per engine version, 5.0 to 5.8, from an empty project
- [ ] Ship the packs inside the image
- [ ] Repeatable procedure for the next engine version *(added)*

### Agent endpoints

- [ ] Tokens scoped to a repository, an organization or a whole forge, and revocable
- [ ] Way to create and revoke tokens; a command-line tool is enough for v0 *(added)*
- [ ] `POST /api/agent/dump`, checking the token's scope on every upload
- [ ] `GET /api/agent/needed`, open to the same tokens

### Enrichment

- [ ] Join parsed graphs with the engine and project packs; fall back to class and member names
- [ ] Enriched data cache layer, with its own size budget
- [ ] Detect project and plugin repositories from the `.uproject` or `.uplugin` at the root
- [ ] In plugin repositories, map `Content/` to `/<PluginName>/`
- [ ] When a pack arrives, redo the cached renders of assets that import a changed module
- [ ] No pack for a commit: use the closest earlier one on the branch and show "symbols from `abc123`"
- [ ] No project pack at all: use the engine pack only
