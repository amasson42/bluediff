# 9. Data assets, structs, enums, curves and string tables

**Done when:** a changed data asset, structure, enumeration, curve or string table opens as a table in the forge, with what changed first.

## Read

- [x] Structures: name, type, default value and options of each field
- [x] Enumerations: shown name, internal name and description of each value
- [x] Curves: each key with its time, value and interpolation, and its tangents when the author set them
- [x] Curve tables: one row for each curve, one column for each time
- [x] String tables: the key and text of each line, with its notes, and the namespace
- [x] Data assets of any class, also the classes that a project makes itself: all settings, one line for each value
- [x] Settings kept in objects inside the asset, such as the modifiers of an input mapping
- [x] Keep out what is not only data. An asset with a graph or a timeline that Bluediff cannot draw keeps the forge's display, and a message says why

## Compare and show

- [x] Follow a field of a structure by its ID and a value of an enumeration by its internal name, so that a new name is one change
- [x] Match the items of a list by what they contain, so that an item added at the top does not mark all the others
- [x] The same rules for a conflict, with each list matched against the common ancestor

## Check

- [x] Test files of each kind from public projects, with older versions of three of them
- [x] Older versions of real assets, compared one after the other
- [x] In the pages of Gitea, Forgejo and GitLab

## Limits

- The value of an enumeration made in the editor is stored by its internal name, such as `NewEnumerator1`. The name that people see is only in the file of the enumeration, so other assets show the internal one.
- A setting equal to the default of its class is not in the file, so it is not in the table. When it goes back to the default, it shows as removed.
- An item moved inside a list shows as removed and added. Another order of the fields of a structure, or of the rows of a table, is not shown.
- Bluediff cannot know that a class of a project is a data asset. It shows any asset that only has settings that it can read in full.
- A curve is a table of its keys, not a drawing.
- A text that comes from a string table shows the table and the key in other assets, because the text is only in the file of the table.
- No public string table with notes was found, so only how they are shown is tested.
- State trees, textures, meshes, sounds, Niagara systems and animation sequences came later, with [milestone 10](10-every-other-asset.md).
