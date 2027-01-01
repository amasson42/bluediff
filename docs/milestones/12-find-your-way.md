# 12. Find your way in a big change

**Done when:** a person who reviews a Blueprint with fifty changes sees each of them without looking for it, and finds any node or value by its name.

## In the viewer

- [x] "Previous" and "Next": go through all the changes of a file, from one graph to the next, with the place in the whole
- [x] Find a text in everything that the file has: titles, comments, pins, settings, widgets and rows, also in the graphs that are not open and in the old version
- [x] Curves drawn, with both versions on the same axes: curve assets, curve tables and the tracks of timelines. In a conflict, the three versions
- [x] An item that moved in a list is one change, and no longer one removed and one added

## In the forge

- [x] The names that people see for the values of an enumeration made in the editor, in place of "NewEnumerator1": they are in the file of the enumeration, which the forge also has
- [x] A "Graph" button on the page of a single file, to look at a Blueprint without a change

## Limits

- The names of an enumeration are found when its file is in the same repository, in the folder that the content of the project or of the same plugin has. In any other case, and on the page where files are dropped, "NewEnumerator1" stays. So do the values of an enumeration of the engine, such as those of Niagara.
- Both versions of a file get the names that the enumeration has in the new version. A new name is a change of the enumeration, and is shown there.
- A view has up to 30 enumerations, and waits up to 5 seconds for them.
- Nodes that only moved are not in the changes that "Next" goes through. The list on the left has them.
- A table is one place for "Next", with its changed rows first.
- An item that moved and also changed still shows as removed and added. So does any item that moved, in the view of a conflict.
- What a curve does before its first key and after its last one is in the table, not in the drawing. The curves inside level sequences, Niagara effects and animations are not drawn.
- No public file with two versions of a curve was found: the drawing of a change is tested on a real curve that was changed by the test.
