# 2. Graph diff viewer

A standalone page where you drop two versions of a Blueprint and see the graph diff. It is the viewer that later goes inside the forge, and it lets you test your own Blueprints without sharing them.

**Done when:** two versions of a Blueprint show side by side, every kind of change in the test pairs is highlighted, nothing can be edited, and a graph of 1,000 nodes stays usable.

## Test the drawing library first

- [ ] Feed parser output to ueblueprint and compare the result with the Unreal editor
- [ ] Make it read-only: keep zoom and pan, turn off moving, linking, deleting and pasting
- [ ] Measure a graph of 1,000 nodes
- [ ] If one of these fails, draw the graphs with our own SVG code instead

## Compare

- [ ] Match graphs by name, nodes by their ID, and pins by their ID, then by name
- [ ] Node states: added, removed, changed, moved only
- [ ] Changes inside a node: default value, link, comment, function or variable it refers to
- [ ] Files that were added or deleted: show the single version
- [ ] Changes to variables, components and class defaults, as a before and after table
- [ ] Test pairs with known changes

## Show

- [ ] Two views: side by side with linked zoom and pan, and a single graph with the changes on it
- [ ] Green for added, red for removed, amber for changed, a quiet style for moved, plus an icon so colour is not the only sign
- [ ] List of changes; a click goes to the node
- [ ] List of graphs, with the changed ones first
- [ ] Unknown node types still appear, with a title made from their class name
- [ ] Light and dark themes
- [ ] Show names and text from the file as plain text only, never as HTML

## Private test page

- [ ] Drop one or two files; everything stays in the browser
- [ ] Report that can be shared safely: engine version, node counts, errors, and no names from the project
