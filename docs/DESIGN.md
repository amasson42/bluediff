# Bluediff — design specification

Dec 9, 2026 · updated Dec 30, 2026 · @Arthur

Bluediff shows Blueprint changes as graphs, inside the pull request and commit pages of a self-hosted git forge. This spec covers v0, the first release, shipped as a beta. The task lists are in [milestones/](milestones/README.md).

## Purpose and scope

Git shows a changed `.uasset` or `.umap` as "binary file changed", so Blueprint changes cannot be reviewed in a pull request. Bluediff adds the missing view: the two versions of the graph, with the changes highlighted, in the page where the review happens.

**Goals**

- Show a graph diff for each changed Blueprint, injected in the forge's own pull request and commit pages.
- Show both sides of a merge conflict, and where they collide.
- Work with Gitea 1.19 and later, with Forgejo and with GitLab, then with other self-hosted forges.
- Work whether LFS files are on local disk or on S3.
- Support Blueprints saved by any Unreal Engine 5 version, without Unreal Engine.
- Reuse existing tools where they are good enough.

**Non-goals**

- A text diff. It was considered and is not enough for reviews.
- Hiding or filtering files. The forge's page keeps showing every file.
- Editing or merging assets.
- Unreal Engine 6, which [will not include Blueprints](https://www.unrealengine.com/news/an-update-on-blueprints-and-the-path-to-ue6).

**How to use this spec**

Treat every decision as settled unless it is listed under [Open questions](#open-questions). Build in the order of the milestones. The forge behaviour described here was checked on real Gitea, Forgejo and GitLab servers in December 2026.

## How it works

Bluediff is a set of static files: a script, a viewer and a parser. The forge serves them and loads the script in its pages. There is no separate server, database or login.

If a part of the project ever needs a server, it runs in Docker, with its setup in this repository. Today that is only the standalone page: `docker compose up -d --build`.

```mermaid
flowchart LR
  page[Forge page] --> script[Bluediff script]
  script -->|downloads both versions with the user's login| forge[Forge]
  forge --> store[(Git or LFS, disk or S3)]
  script -->|bytes| worker[Parser in a web worker]
  worker -->|two graphs| viewer[Diff and viewer]
  viewer --> page
```

1. The script finds the `.uasset` and `.umap` files in the diff page and adds a "Graph" button to each. The button also opens a file that the forge has folded: Gitea and Forgejo fold a file that was only moved, and give no way to unfold it.
2. When the user opens one, it downloads the version before and the version after from the forge.
3. The parser turns each version into a list of graphs, nodes, pins and links.
4. The diff compares the two, and the viewer draws them in the page.

The first asset of a page also has an "All assets" button. It opens a list with the name, the kind and the changes of each asset, and the graph of any of them. The list downloads and reads both versions of every asset, four at a time, so it only starts on a click.

The forge decides what the user can read, as for any other download. No file leaves the browser.

## Parts

| Part | Choice | Why |
| --- | --- | --- |
| Page script and viewer | TypeScript, built with Vite | Runs in the page. The script stays small, and the viewer loads only when a graph is opened |
| Parser | [rust-uasset](https://github.com/tera8m4/rust-uasset) (MIT-0), compiled to WebAssembly | Reads nodes, pins, default values, links and comments from UE 4.21 to 5.9, and works from memory. The repository holds a [copy with small fixes](../parser/vendor/rust-uasset/BLUEDIFF.md) |
| Parser host | Web worker loaded from its own file | Gitea 28's security policy blocks WebAssembly in the page, but a worker loaded from a file follows its own policy. A slow or broken file cannot freeze the page |
| Graph drawing | Our own SVG code | Read-only, fast with 1,000 nodes, and shows the changes directly on the nodes, pins and links |

The parser stays at a fixed version. It passed its first test on 74 public Blueprints.

[ueblueprint](https://github.com/barsdeveloper/ueblueprint) was the first choice for drawing. It was dropped after a test: it is an editor with no read-only mode, it needed about 20 seconds to open 1,000 nodes, and it only reads Unreal's copy-paste text.

## Supported assets and versions

| Asset type | Behaviour | When |
| --- | --- | --- |
| Blueprint graphs (classes, function libraries, macro libraries, interfaces) | Graph diff | v0 |
| Blueprint variables, components and class defaults | Before and after table | v0 |
| Inherited components, timelines | Before and after table | Milestone 11 |
| Animation Blueprints | Graph diff, with the state machines and what is inside each state and transition | Milestone 7 |
| UI widgets | Tree diff of the widgets, tables of the bindings and animations | Milestone 7 |
| Materials and material functions | Graph diff | Milestone 7 |
| Material instances, data tables | Table diff | Milestone 7 |
| Data assets, structs, enums, curves, curve tables, string tables | Table diff | Milestone 9 |
| Actors of a level that are saved in a file each | Table diff | Milestone 10 |
| Textures | Before and after image | Milestone 10 |
| Animation montages and composites, blend spaces | Tables: sections, segments, notifies, axes, samples | Milestone 10 |
| Niagara systems, emitters and scripts | Tree of emitters, stages and modules, with the value of each input. Graphs of the scripts that are made for the effect | Milestone 10 |
| PCG graphs and their instances | Graph with the settings of each node, and a table for the parameters | Milestone 10 |
| MetaSounds | Graph, inputs and variables, from the document that is in the asset | Milestone 10 |
| Level sequences and other sequences | Tree of objects, tracks and sections, with a line for each key. Events are graphs | Milestone 10 |
| Control rigs | Graphs, from the form that the engine runs: the one of the editor can be saved without its pins | Milestone 10 |
| State trees | Tree of states. Tasks, conditions and transitions are under their state, with where their inputs come from | Milestone 10 |
| Sound cues | Graph | Milestone 10 |
| Skeletons | Tree of bones, with the place of each one | Milestone 10 |
| Physics assets | Tree of bodies with their shapes. A constraint is under the body that it holds, and gives its place in the tree | Milestone 11 |
| IK rigs and retargeters | Tree of solvers or steps, goals and chains. Table for the poses | Milestone 11 |
| Meshes, animation sequences, sounds, and any class that is not in this table | Settings, what the Content Browser says about it (triangles, length), and its preview. The page says what is not compared | Milestone 10 |
| Behavior trees, environment queries | Graph from top to bottom. Decorators, services and tests are rows of their node | Milestone 10 |
| Maps (`.umap`) | List of the actors with their settings, the settings of the world, the levels inside it, and the graphs of the level Blueprint | Milestone 10 |

- v0 supports files saved by Unreal Engine 5.0 to 5.9.
- A file saved by an unknown newer version is tried anyway, and shown with a warning.
- A file that is not handled keeps the forge's normal display. Opening it says why there is no graph.

## Reading Blueprints

The parser gives the viewer a model that does not depend on the engine version:

- **Graph:** name, kind (event, function, macro, collapsed), nodes.
- **Node:** ID (`NodeGuid`), class, function or variable it refers to, position, size, comment, pins.
- **Pin:** ID, name, direction, type, default value, hidden or not, links to other pins.
- **Blueprint:** parent class, variables, components, class defaults. Other assets do not have it.
- **Widget:** ID, name, class, parent, settings of its place in the parent, own settings.
- **Picture:** its place in the file, format and size. The page has the file, and the browser decodes it.
- **Curve:** its keys, as points to draw. The table with the same keys says it in words.
- **Table:** columns and rows. Used for data tables, material parameters, widget bindings and animations, and for all that is in a data asset, a structure, an enumeration, a curve or a string table.

Rules:

- Include comment boxes, reroute nodes and graphs inside collapsed nodes.
- Properties equal to their default are missing from the file. A node with no stored position is at 0.
- Titles come from the class and member names, cleaned up: `K2_SetActorLocation` becomes "Set Actor Location". Display names that a project sets in its own C++ code are not in the file, so they are not shown. A call says "Target is …" when its target pin is visible, like the editor.
- A graph inside a state, a transition or a collapsed node names the node that contains it.
- Materials store each link once, on the node that receives it, so the parser writes the other end. A material lists its expressions, and the list can miss some that are used: what the listed ones use is read too, and the rest is left out as unused.
- A structure is read value by value ("Brush.TintColor"), so that a change names the one value that is different.
- A project makes data assets of its own classes, and the file does not say what a class is made from. So the content decides: an asset that only has settings, all of them read, is shown as a table. One that also has a graph or a timeline is not, because the table would hide it.
- The file of a level actor has a name made of random letters, so the view starts with the label that the editor shows. Each component has its own table, and what the engine computes is left out.
- The actors of a map are sorted by label, because their order in the file means nothing. An actor that is attached to another one is under it.
- What a Blueprint changes in a component of its C++ class is saved with the class defaults, and what it changes in one of its parent Blueprint in a list of overrides. Both are rows of the table of components, marked "(inherited)".
- The settings of a data asset include those of the objects inside it, one line for each value.
- In Blueprints, every link is stored on both of its ends. If the two ends disagree, show the graph with a warning.

## Diff

- Match graphs by name, nodes by ID, and pins by ID, then by name.
- Node states: added, removed, changed, moved only.
- A node is changed when a default value, a link, its comment, its pins, or the function or variable it refers to is different.
- For an added or deleted file, show the single version.
- Variables, components and class defaults are compared as before and after tables.
- Match widgets by ID, or by name when an engine does not store IDs. When one widget moves, only that one is marked, not those after it.
- Match table rows by name, and columns by name. A new column is one change, not one for each row. Another order of the columns is not a change.
- Match the fields of a structure by ID, the values of an enumeration by internal name, and the texts of a string table by key.
- Match the items of a list by what they contain, not by their number. Two items that are the same count more than two that are close. An item that is the same in another place is one change, "Items[1] → Items[5]", and the items around it did not move. For a conflict, an item that moved is removed and added, and the items of each side are matched with those of the common ancestor.
- A change in a nested graph marks each node that leads to it.

### Two sides and their common ancestor

Each side is compared with the common ancestor by the rules above, then the changes are sorted: only one side, both sides without a conflict, or in conflict.

A conflict is:

- the same pin, setting, cell or name changed in two ways;
- two new links on a pin that can only have one, or a new link and a new value on the same pin;
- a pin, node, widget, row or graph deleted on one side and changed on the other;
- a graph, widget or variable with the same name added on both sides, when they are not the same.

Not a conflict: the same change on both sides, two different settings of one node or variable, and nodes that were only moved.

The value of a structure is one setting on a node, and one cell in a data table. Two sides that changed different parts of it are shown as a conflict: this asks for one look too many, and never hides one.

## Viewer

- Two views: side by side with linked zoom and pan, and a single graph with the changes on it.
- Green for added, red for removed, amber for changed, a quiet style for moved. An icon repeats the meaning of each colour.
- A list of changes, such as "Default of Duration changed 1.0 → 2.0". A click goes to the node.
- A list of graphs, with the changed ones first.
- Looks like the Unreal editor: same positions and row heights, so that wires run the same way, same names for pins, and comment titles in the size the author chose. This was checked with the editor's own picture of a public Blueprint. Colours are not copied where they would hide the colours of the changes: comment boxes are always grey.
- Values are on the nodes: booleans as switches, colours as squares, text in full on up to 12 lines, under the name of its pin like in the editor. A changed value shows the old and the new one. The details have the value as the file has it. Structs other than colours are only written in the details, or when they changed.
- State machines are drawn like in the editor: a transition is a round button between two states. A double click on a node opens the graph inside it, and a button leads back.
- UI widgets are a list with one line each, indented like the tree in the editor. A click shows the settings of the widget, changed ones first.
- Pictures are next to each other, then the new one in grey with the changed pixels in red. They are drawn on a canvas, since a page can forbid pictures that do not come from its own address.
- Curves are drawn above the table of their keys, with both versions on the same axes, and those that changed first. The parser gives the two points that bend each part of a curve, so the browser draws the same line as the engine.
- "Next" and "Previous" go through the changes of the whole file, in the order of the lists on the left. In a conflict, the conflicts of each graph come first.
- The search looks in everything that the viewer can show, in both versions. Spaces and capitals do not count, so "set actor" finds `K2_SetActorLocation`. What is written there never reaches the forge's page, which could take the letters for its own shortcuts.
- Changed rows of a table come first. The others are shown 200 at first, then on demand.
- Read-only: zoom and pan work; moving, linking, deleting and pasting do not.
- Unknown node types still appear, with their pins and a title made from their class name.
- Follows the forge's light or dark theme.
- A graph of 1,000 nodes stays usable.
- "Copy link" gives the address of the page with the file, the graph and the selected node after the `#`. That part never goes to the forge, and it uses the name of the graph and the ID of the node, so the link still works after new commits. When the page has not loaded that file, it opens in the list. The standalone page and the view of a conflict have no links.

**A conflict.** Three graphs with linked zoom and pan: the target branch, the common ancestor and the pull request. Or a single graph with the changes of both sides. Here a colour and a sign say who made the change: `◀` the target branch, `▶` the pull request, `=` both without a conflict, `!` a conflict. The list starts with the conflicts, and the details of a node have the value of each version. When one side deleted the file, the view shows what the other side changed.

**Standalone page.** The same viewer also exists as a page where the user drops one or two files, or three for a conflict. It is used for development, and lets anyone test private Blueprints without sharing them. It can produce a report with the engine version, node counts and errors, and no names from the project.

## Forge integration

Everything that depends on a forge is in an adapter with four jobs: find the changed files in the page, find the two versions, download them, and choose where the viewer goes. It can also say which files are in conflict, give all changed files when the page only loads a part of them, and download another file of the same commit. The [adapter guide](ADAPTERS.md) explains how to write one.

**Conflicts.** The list of changed files of a pull request also holds the files in conflict, so their "Conflict" button is there, next to "Graph". The forge already knows which files collide, so the script asks it instead of comparing files itself. The third version is the newest one of the target branch.

**Names of enumerations.** An asset stores the value of an enumeration made in the editor as "E_Color::NewEnumerator1", and the package of the enumeration, "/Game/Data/E_Color". The name that people see is only in the file of the enumeration. The script finds that file from the path of the asset and its own package, which share the folder of the content, and downloads it as it is in the new version. If it is not there, or takes more than 5 seconds, the internal name stays.

There are two ways to run it, with the same code: files installed in the forge, or a browser extension.

### Gitea and Forgejo

One adapter covers both, from Gitea 1.19.

**Finding files.** Each file in the diff has `data-old-filename` and `data-new-filename`. Large diffs load files later, so the script also watches for new ones.

**Finding and downloading the two versions.** The forge's API does not accept the browser's login, so the script uses the normal web addresses.

| Page | How to find the versions | Download address |
| --- | --- | --- |
| Commit | The commit and its parent are in the page | `/{owner}/{repo}/media/commit/{commit}/{path}` |
| Pull request | `{pull request}.diff` lists the files. It compares the merge base with the head, so it only contains the pull request's own changes | `/{owner}/{repo}/media/blob/{id}` |
| The first commits of a pull request, up to one | The new version is at the commit in the address. The old one is where the pull request starts, as explained below | Both of the above |
| One commit, or a range of commits, of a pull request | The commits are in the address | As for a commit |
| Two branches, tags or commits (`/compare/`) | The page names both commits, as explained below | As for a commit. The new version can be in a fork |

The download address of a pull request needs the full ID of each version, and there are two ways to get it:

- **File in LFS:** the diff contains the whole pointer file, but only a short ID. The script computes the full ID from the pointer, and checks it against the short one.
- **File in git:** `{pull request}.diff?binary=true` has the full IDs. It also has the full content of these files, so it can be large. The script reads it only if it needs it, once per page.

**First commits of a pull request.** `/files/{commit}` compares with the merge base, which the page does not name. The diff of the whole pull request starts there too, so the script takes the old version from it. A file that is not in that diff is the same at both ends of the pull request, so the script takes it from the last commit. This view exists in Forgejo and in Gitea 1.21 to 1.23.

**Compare pages.** The address only has names, and a branch can move, so the script takes the commits from the page. Gitea, and Forgejo before 13, link to both above the list of commits. Forgejo from 11 has both in the address of "Download diff file". For `a...b`, the first one is the common ancestor, which is what the forge compares. If neither is there, there is no button. When a pull request between the two branches exists, Gitea shows a link to it in place of the files.

**The page of one file** (`/src/branch/`, `/src/tag/` or `/src/commit/`). It shows one version. The path and the commit come from its "Permalink", because a branch can move, and because its name can have slashes. Newer versions have a tree of files on the left, which changes the page without loading it, so the script reads them again each time the page changes.

**Conflicts.** The first tab of a pull request lists the files in conflict, in every version. The script reads it once, when the page has a changed asset. The target branch is the link in the title of the pull request that has the ID `branch_target`, and `/media/branch/{branch}/{path}` gives its version. The forge names one common ancestor. When there are several, its pages do not say it, so the script cannot either.

**LFS.**

- The `media` addresses return the real file, wherever the forge stores it.
- With `SERVE_DIRECT = true`, which is not the default, the forge redirects the browser to S3. The bucket can refuse the browser. In Gitea, the script then downloads the file from its LFS address, `{repo}.git/info/lfs/objects/{oid}`, which accepts the browser's login and does not redirect. Forgejo answers there with a password window, so the script does not try: the bucket must allow the forge's address, and a message explains it.
- When a repository does not have an LFS file, the forge returns the small pointer file without an error. The script detects this. For a pull request from a fork, it then tries the fork.

**Installing.** The admin copies the files into the forge's custom folder and adds one line to `templates/custom/footer.tmpl`:

```html
<script type="module" src="{{AppSubUrl}}/assets/bluediff/bluediff.js?v=f8b37372"></script>
```

The steps are in the [install guide](INSTALL.md).

| Forge version | Folder for the files, inside the custom folder |
| --- | --- |
| Gitea 1.19 and 1.20 | `public/bluediff/` |
| Gitea 1.21 and later, Forgejo 1.21 and later | `public/assets/bluediff/` |

### GitLab

One adapter covers two page designs. The newest versions say in each file's box which paths and commits they compare. The older ones do not, so the paths come from the lists that the page itself loads, and the commits from the API. GitLab's API accepts the browser's login for reading.

| Page | How to find the versions |
| --- | --- |
| Commit | The API gives the parent |
| Merge request | The commits are in the page, or in the API's list of versions. They are the last common commit and the head |
| One commit, one version or two versions of a merge request | From the address |
| One file (`/-/blob/`) | One version, at the commit that its "Permalink" names |
| Two branches, tags or commits (`/-/compare/`) | The API gives the commits of both names and their common ancestor. The script asks when the files appear, then checks that the new commit is the one the page shows |

**Comparing with a fork.** The API only finds the common ancestor of two commits of the same project. For a fork, the script takes the commits that only the new version has, and those they start from. It uses one of these if the original project has them all and it comes after all the others. If not, it shows a message and no graph.

**Conflicts.** The list of files that the page itself loads says which ones collide, and names the target branch. It names none until GitLab has checked the merge request, a moment after somebody opens it, so the script waits for that. Older versions, such as 16.11 and 17.1, know that there is a conflict but cannot name a binary file. There, the script takes the files that both sides changed and that differ in the end: Git never merges a binary file, so this is the same list. When two branches were merged into each other before, they can have several common ancestors: the script finds it with the API, and a message says that some changes may be on the wrong side.

Every file comes from `/{project}/-/raw/{commit}/{path}`, which sends the real file for LFS, also when only the fork has it.

- **Missing files.** GitLab gives the same answer for a file that does not exist and for one that LFS does not have. A second request to the API tells them apart.
- **Boxes used again.** Older versions only draw the files in view, and use the same box for another file while the user scrolls. The script checks each box when the page changes, and removes a graph that is not for the current file.
- **S3.** By default GitLab sends the browser to S3, so the bucket must allow the forge's address, or the user needs the extension.

**Installing.** GitLab can load a custom script [since 17.1](https://docs.gitlab.com/administration/custom_html_header_tags/). Its own web server serves the files, from a folder that survives updates. Older versions, and GitLab.com, need the extension.

### Browser extension

For Chrome and Firefox, built from the same code. It is for forges that cannot load a custom script, and for users who do not manage the server. See the [guide](EXTENSION.md).

| Part | What it does |
| --- | --- |
| Page script | Finds the files and downloads them, like the installed script |
| Frame | Reads and draws the files. A page's rules forbid an extension from starting a worker in it, but not in a frame that belongs to the extension |
| Background script | Starts the page script on the chosen sites, and downloads what S3 refuses to the page |
| Menu | Turns sites on and off, and asks for the permission to read an S3 address |

It runs on no site until the user chooses one. When a forge has the script too, only the first to start runs.

### Other forges

Added on demand. Each one needs its own adapter, so support for every forge is not promised.

## Security and privacy

- The script runs in every forge page with the user's login. Whoever controls its files can act as any user who opens a page. The install guide must say so, and the files are served by the forge itself, never from another site.
- The script only reads. It sends nothing to the forge or to any other server.
- The extension asks for one site at a time. Its background script only downloads files of the site that the request comes from, and any page can show its frame, but the frame only draws the files that it is given.
- Every Blueprint is untrusted, since anyone who can push can submit one. The parser runs in a worker with a time limit and a size limit, and is fuzz tested. Limits: 64 MB per file, 10 seconds, 1 GB of memory, and 4 files at a time.
- Names, comments and text from a file are shown as plain text, never as HTML.
- If Bluediff fails, the forge's page keeps working as before.

## Tests

- **Parser:** public Blueprints from every version from 5.0 to 5.9. [uasset-reader-js](https://github.com/blueprintue/uasset-reader-js) (MIT) has one per version, but most are nearly empty. Larger ones come from open-source projects or an empty Unreal project. No private Blueprint is needed.
- **Reference:** for some of them, the text that Unreal copies with Ctrl+C, which lists the same nodes and pins.
- **Diff:** pairs of files with known changes, and sets of three with known conflicts: made on real Blueprints, and three real versions of a public one.
- **Forges:** browser tests on real servers in Docker, filled with real `git push`es: Gitea 1.19, the last release of each later series and the newest one, and on the oldest supported, long-term and newest Forgejo, and GitLab before and after custom scripts, with both page designs. Each one is tested with the installed files and with the extension.
- **Storage:** files in git, in LFS on disk, in LFS on S3, and on S3 with `SERVE_DIRECT`.
- **Browsers:** Chrome, Firefox and Safari. The extension: Chromium, and a shorter test in Firefox.

## Delivery

Each milestone ends with something usable. The first two start with a test of the riskiest part.

1. [Read Blueprints in the browser](milestones/01-read-blueprints-in-the-browser.md)
2. [Graph diff viewer](milestones/02-graph-diff-viewer.md), as a standalone page
3. [Gitea and Forgejo](milestones/03-gitea-and-forgejo.md). This completes v0
4. [Other forges](milestones/04-other-forges.md)

Later: the other asset types listed under [Supported assets and versions](#supported-assets-and-versions).

## Open questions

- Automatic merge of binary files for known formats with deterministic algorithms, or a way to quickly fix a binary merge conflict. This would change the scope, since merging is a non-goal today: Bluediff shows a conflict, and does not write a file.
- Integration with Perforce. Its review tool, Swarm (now P4 Code Review), is a web page, so an adapter may be possible. This has not been studied.

## Changes from the first design

The [first design](milestones/full-service/DESIGN.md) described a complete service. It was replaced on December 27, 2026, because the goal is only to show graph diffs in the forge's pages.

| First design | Now |
| --- | --- |
| Go service with PostgreSQL, job queue and cache | Static files served by the forge |
| New parser written in Go | Existing parser, compiled for the browser |
| OAuth login, signed links and service accounts | The user's existing forge login |
| Polling, webhooks and commit status links | Nothing to watch: the diff is made when a page is opened |
| Separate page for the whole pull request | The forge's own page |
| Unreal plugin and symbol packs | Dropped. The cost is that display names set in a project's own C++ code are not shown |
| Embed script, `postMessage` protocol and JSON API | Dropped: the viewer is already in the page |
