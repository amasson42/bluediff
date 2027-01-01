# Bluediff milestones

**Goal:** show Blueprint changes as graphs, inside the pull request and commit pages of a self-hosted git forge.

The design is in [DESIGN.md](../DESIGN.md).

**Approach:** a script added to the forge's pages. For each changed `.uasset` or `.umap`, it downloads both versions from the forge with the user's own login, reads them in the browser, and draws the two graphs with the changes highlighted. There is no separate server, database or login, and no file leaves the browser.

| # | Milestone | What you have at the end |
| --- | --- | --- |
| 1 | [Read Blueprints in the browser](01-read-blueprints-in-the-browser.md) | Nodes, pins and links from any UE 5 Blueprint, without the engine |
| 2 | [Graph diff viewer](02-graph-diff-viewer.md) | A page where you drop two files and see the graph diff |
| 3 | [Gitea and Forgejo](03-gitea-and-forgejo.md) | The same viewer inside pull request and commit pages |
| 4 | [Other forges](04-other-forges.md) | A browser extension, and GitLab support |
| 5 | [Tests and ready-made downloads](05-tests-and-downloads.md) | The Docker image, and the forge files and extension to download, published only when the tests pass |
| 6 | [Compare pages and values on nodes](06-compare-pages-and-node-values.md) | Graphs between two branches, and nodes that show values like the editor |
| 7 | [More kinds of assets](07-more-kinds-of-assets.md) | UI widgets, animation graphs, materials and data tables |
| 8 | [Merge conflicts](08-merge-conflicts.md) | A three-way view of a Blueprint changed on both sides |
| 9 | [Data assets, structs, enums, curves and string tables](09-data-assets.md) | Before and after tables of assets that hold only data |
| 10 | [Every other asset](10-every-other-asset.md) | Level actors, textures, AI, effects, sounds, sequences and maps |
| 11 | [Whole pull requests](11-whole-pull-requests.md) | Inherited components, timelines, physics and IK, a summary of the page, and links to a node |
| 12 | [Find your way in a big change](12-find-your-way.md) | Go from change to change, find any text, see curves as curves, and look at a file without a change |

## How the plan meets each requirement

| Requirement | Answer | Limit |
| --- | --- | --- |
| Graph diff injected in the page | The script adds the viewer to each `.uasset` and `.umap` in the diff | |
| Gitea 1.19 or newer, and Forgejo | One script for both. The page markers and download addresses it needs are the same from Gitea 1.19 to 28.5 and in Forgejo | |
| Any other self-hosted git | GitLab is done. For others, a small adapter per forge, with a [guide](../ADAPTERS.md). A browser extension covers forges that cannot load a custom script | Each forge needs its own adapter |
| LFS on S3 or on local disk | The script downloads through the forge, which reads the file from wherever it is stored | On Forgejo with `SERVE_DIRECT = true`, and on GitLab without `proxy_download`, the S3 bucket must allow requests from the forge's address. The extension does not need this |
| Any UE 5 version | The chosen parser read public Blueprints from every version from 5.0 to 5.9 | The Blueprints of your project may use nodes from plugins that no test file has. They still appear, with less detail |
| Your Blueprints stay private | Tests use public Blueprints. The page from milestone 2 lets you try your own files without uploading them | |

## Tools to reuse

| Part | Tool | License | Why |
| --- | --- | --- | --- |
| Parser | [rust-uasset](https://github.com/tera8m4/rust-uasset) | MIT-0 | Reads nodes, pins, default values, links and comments, and works from memory, so it can be compiled for the browser |
| Test files | [uasset-reader-js](https://github.com/blueprintue/uasset-reader-js) | MIT | Blueprints saved by every version from 5.0 to 5.9 |

Not chosen: ueblueprint for the drawing, because it is an editor with no read-only mode and is slow with large graphs; the parser in uasset-reader-js, which guesses pins by scanning bytes and does not read their default values, and BlueprintReview, whose posts mention no license and no way to embed it.

## Checked and not checked

Checked by running it: the parser, on 261 public Blueprints and on damaged files, and as WebAssembly in Chromium, Firefox and WebKit, on a page with the same script policy as Gitea 28.

Other kinds of assets, on about 300 public files and older versions of them. UI widgets from 5.0 to 5.9, except 5.4. Animation Blueprints from 5.0 to 5.8, except 5.5. Materials, functions and instances from 5.0 to 5.8, except 5.1 and 5.6. Data tables from 5.3 to 5.8, except 5.5.

Assets that hold only data, on about 700 public files and older versions of them. Data assets from 5.0 to 5.9. Structures from 5.0 to 5.6, except 5.2, 5.3 and 5.5. Enumerations from 5.1 to 5.8, except 5.2 and 5.7. Curves from 5.0 to 5.6. Curve tables from 5.4 to 5.7, except 5.5. String tables from 5.4, 5.5 and 5.9.

Every other kind, on about 470 public files and 300 older versions of them. Those with few files: control rigs (4) from 5.4 and 5.8, PCG graphs (6) from 5.6 and 5.8, environment queries (6) from 5.2 and 5.3. Maps (28) from 5.0 to 5.8, except 5.1, and Niagara effects (35) from 5.0 to 5.8.

Checked on real servers, in private repositories: the last release of each Gitea series from 1.19 to 28.5, and Forgejo 1.21, 7, 10, 11, 13, 15, 16 and 17, in Chromium, Firefox and WebKit. LFS on S3, on S3 with `SERVE_DIRECT`, and a forge under a sub-path, on the newest versions only.

Also on real servers: GitLab 16.11 (extension only), 17.1, 18.11 and 19.7, with files in git, in LFS on disk, and on 19.7 in LFS on S3 and under a sub-path. All in Chromium, and 18.11 and the sub-path also in Firefox and WebKit. The extension in Chromium on these and on Gitea and Forgejo, with a shorter test in Firefox. Compare pages on all of these versions, also between a fork and its original.

The page of a single file, and the names of an enumeration from its own file, on Gitea 1.19 and 28.5, Forgejo 17, and GitLab 17.1 and 19.7, in Chromium, and in the three browsers on the newest Gitea and Forgejo.

Conflicts in a pull request on all of these versions, in Chromium, and in the three browsers on the newest Gitea.

**Not run yet:** a conflict made by two people in the Unreal editor, materials, animation Blueprints, data tables, structures, enumerations and curves saved by 5.9, for which no public file was found, two versions of a curve from the history of a project, a comparison of these with pictures of the editor, the browser's own permission window, which a test cannot click, and Safari itself. The drawing was compared with one picture of the editor, of a large event graph, where booleans and one colour are visible.

## The earlier plan

[full-service/](full-service/README.md) holds the first design, for a complete service, and its task lists. It is kept for reference only.
