# 10. Every other asset

**Done when:** no changed `.uasset` or `.umap` is only "binary file changed": the page shows what somebody changed in it, and says what it does not compare.

## Assets

- [x] Actors of a level saved in a file each: label, level, place and settings, with a table for each component
- [x] Textures: both pictures, what is different between them, and the settings
- [x] Behavior trees and environment queries: graph, with decorators, services, tests and the settings of each task
- [x] State trees: the states, with their tasks, conditions and transitions
- [x] Animation montages, blend spaces and other compositions: sections, segments, notifies, axes and samples
- [x] Control rigs: graphs and functions, with the value of each pin
- [x] Niagara effects: emitters, modules and graphs
- [x] PCG graphs, with their parameters
- [x] MetaSounds: graph, with the inputs and variables. A graph that a script made again, with new IDs, is compared by the kind and place of its nodes
- [x] Level sequences: objects, tracks, sections, keys, and the graphs of their events
- [x] Meshes, skeletons, animation sequences, sounds and any other kind: settings and preview image, with the bones of a skeleton and the graph of a sound cue
- [x] Maps: the actors in a `.umap`, with their settings and those of the world, and the level Blueprint

## Limits

- The file of an actor has a name made of random letters, and the list of files of the forge shows only that. The label of the actor appears when its graph is opened.
- A folder of the Outliner is a file of its own. An actor only has the ID of its folder.
- When a map saves each actor in a file of its own, its `.umap` only has the settings of the world. The page says where the actors are.
- The shape of a landscape, and the light that is built into a map, are not compared.
- The hierarchy of a control rig (bones, controls, nulls) is in a format that changes with each engine. It is not compared, and the page says so.
- The options of a Niagara module that are an enumeration of the engine show as "NewEnumerator1": their names are not in the asset.
- The shape of a mesh, the movement of the bones in an animation and the sound of a wave are not compared. The page says so, and shows how many triangles or seconds there are.
- Unreal packs most pictures in a way that only its own code can read: the open decoder that exists has an unclear license. Then the preview of the editor is shown, 256 pixels wide at most. When the picture is a PNG or a JPEG stored as it is, it is shown in full.
