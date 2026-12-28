# 7. More kinds of assets

**Done when:** a changed Material, animation graph, UI widget or data table shows what changed, in the page of the forge, for files saved by 5.0 to 5.9.

Before this milestone, UI widgets and animation Blueprints only showed their Blueprint graphs, and materials and data tables answered "not a Blueprint".

## First

- [x] Public test files for each kind, with their licenses, from several engine versions
- [x] Extend the model: a file can hold a graph, a tree or a table, and the page shows the right view for each
- [x] Keep the clear message for the kinds that are still not supported

## UI widgets

- [x] The tree of widgets, with added, removed, moved and changed widgets
- [x] Settings of each widget and of its place in its parent, before and after
- [x] Bindings and animations as tables

## Animation graphs

- [x] State machines: states and transitions, drawn like in the editor
- [x] The graph inside each state and each transition rule, opened from its node
- [x] Settings of the animation nodes, before and after

## Materials

- [x] Material graphs: expressions, their inputs and their links, which are stored in another way than Blueprint links
- [x] Material functions
- [x] Material instances: a table of the parameters that they change

## Data tables

- [x] Rows and columns, with added, removed and changed rows
- [x] Rows whose structure is a Blueprint structure, and rows whose structure is in C++

## Limits

- No public material, animation Blueprint or data table saved by 5.9 was found, so these are checked up to 5.8. UI widgets are checked up to 5.9.
- A value that a material parameter has by default, in its parent, is not in the file of the instance: only the parameters that the instance changes are listed.
- The graph inside a material function is in the function's own file. The material shows the call.
- Names set in a project's C++ code, such as the pins of its own material expressions, are cleaned up from their code names.
