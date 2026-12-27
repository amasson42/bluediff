# 2. Graph diff viewer

A standalone page where you drop two versions of a Blueprint and see the graph diff. It is the viewer that later goes inside the forge, and it lets you test your own Blueprints without sharing them.

**Done when:** two versions of a Blueprint show side by side, every kind of change in the test pairs is highlighted, nothing can be edited, and a graph of 1,000 nodes stays usable.

## Test the drawing library first

- [x] Check if ueblueprint 3.0.0 can be read-only: no. Moving, linking, pasting and typing are built into every node and pin, with no way to turn them off
- [x] Measure a graph of 1,000 nodes: about 20 seconds to open in ueblueprint. With our own code: about 1 second, then 60 frames per second in Chromium and Firefox, and about 20 in WebKit without a graphics card
- [x] Draw the graphs with our own SVG code instead
- [x] Compare a drawn graph with the Unreal editor, using the picture that a public project publishes of its own Blueprint. Same nodes, wires and positions. The names of pins, the titles, the first row of events and "Set" nodes, and the size of comment titles were corrected

## Compare

- [x] Match graphs by name, nodes by their ID, and pins by their ID, then by name. Comment boxes that were made again are found by their text
- [x] Node states: added, removed, changed, moved only
- [x] Changes inside a node: default value, link, comment, function or variable it refers to
- [x] Files that were added or deleted: show the single version
- [x] Changes to variables, components and class defaults, as a before and after table
- [x] Test pairs with known changes: edited copies, and real commits of public projects

## Show

- [x] Two views: side by side with linked zoom and pan, and a single graph with the changes on it
- [x] Green for added, red for removed, amber for changed, a quiet style for moved, plus an icon so colour is not the only sign
- [x] List of changes; a click goes to the node
- [x] List of graphs, with the changed ones first
- [x] Unknown node types still appear, with a title made from their class name
- [x] Light and dark themes
- [x] Show names and text from the file as plain text only, never as HTML

## Private test page

- [x] Drop one or two files; everything stays in the browser
- [x] Report that can be shared safely: engine version, node counts, errors, and no names from the project
