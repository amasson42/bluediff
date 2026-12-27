# 2. Pins and links

Read the pin block that each node stores after its tagged properties. Unreal writes it in a custom binary format that differs between engine versions, and its `FText` fields are the hardest part.

**Done when:** pins, default values and links match the Ctrl+C exports on the whole test set.

**Spec:** [Parser, "What to read" step 5](DESIGN.md#parser-reading-uasset-without-the-engine)

## Needed from the owner

- [ ] Test Blueprints, with their Ctrl+C text, that cover arrays, sets, maps, pins passed by reference, split struct pins, reroute nodes, localized text and string table text *(added)*

## Tasks

### Format

- [ ] Compare `EdGraphPin.cpp` across 5.0 to 5.8 and write down what changes in each version
- [ ] Do the same for `FText` *(added)*

### Pins

- [ ] Find the start of the pin block after the tagged properties
- [ ] Pin ID, name and direction
- [ ] Pin type: category, subcategory, subcategory object, container type, reference flag
- [ ] Default value, default object and default text
- [ ] Hidden flag
- [ ] Parent and sub-pins of split struct pins *(added)*
- [ ] Extra data that some node classes write after their pins, such as custom events and function entries *(added)*

### Text

- [ ] Each `FText` form found in the test set: plain, localized, string table, formatted
- [ ] An unknown form marks the file "not handled" instead of giving wrong output

### Links

- [ ] `LinkedTo`: owning node and pin ID of each link
- [ ] Resolve each link to a node and pin of the same graph
- [ ] Check that both ends of a link agree, and choose what happens when they do not *(added)*

### Tests

- [ ] Extend the Ctrl+C reader to pins
- [ ] Compare pins, defaults and links with the exports, for each engine version
- [ ] Fuzz targets for the pin block and `FText`
- [ ] Raise the parser version number
