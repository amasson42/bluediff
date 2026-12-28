# 7. More kinds of assets

**Done when:** a changed Material, animation graph, UI widget or data table shows what changed, in the page of the forge, for files saved by 5.0 to 5.9.

Today, UI widgets and animation Blueprints open, but only show their Blueprint graphs. Materials and data tables answer "not a Blueprint".

## First

- [ ] Public test files for each kind, with their licenses, from several engine versions
- [ ] Extend the model: a file can hold a graph, a tree or a table, and the page shows the right view for each
- [ ] Keep the clear message for the kinds that are still not supported

## UI widgets

- [ ] The tree of widgets, with added, removed, moved and changed widgets
- [ ] Settings of each widget and of its place in its parent, before and after
- [ ] Bindings and animations as tables

## Animation graphs

- [ ] State machines: states and transitions, drawn like in the editor
- [ ] The graph inside each state and each transition rule, opened from its node
- [ ] Settings of the animation nodes, before and after

## Materials

- [ ] Material graphs: expressions, their inputs and their links, which are stored in another way than Blueprint links
- [ ] Material functions
- [ ] Material instances: a table of the parameters that they change

## Data tables

- [ ] Rows and columns, with added, removed and changed rows
- [ ] Rows whose structure is a Blueprint structure, and rows whose structure is in C++
