# 11. Nothing left out, and a whole pull request at a glance

**Done when:** a changed setting shows wherever Unreal saves it in a Blueprint, and a person who opens a pull request with forty assets knows in one look what each of them is and what changed in it.

## Blueprints

- [x] Settings of the components that come from the C++ class or from the parent Blueprint, such as the walk speed of a character
- [x] Timelines: length, tracks and keys
- [x] One line for each value in the settings of components, class defaults and variables, so that a change names the value

## Assets for animation and physics

- [x] Physics assets: a tree with the shapes and settings of each bone, and the constraints between them
- [x] IK rigs and retargeters: goals, solvers, chains, steps and poses

## A whole pull request

- [x] A list of all changed assets of the page: real name, kind and what changed, also for level actors, whose files have random names
- [x] A link to one graph and one node, to send to somebody

## Limits

- The list of assets downloads both versions of every asset, so it only starts on a click.
- On Gitea and Forgejo, a compare page, or a part of a pull request, only lists the files that the page has loaded.
- A file in conflict has links in its "Graph" view, not in its "Conflict" view.
- Of a convex shape in a physics asset, only the size and the number of points are compared. The page says so.
- Only what is different from the C++ class or the parent Blueprint is in the file. A setting that goes back to the value of its parent shows as removed.
