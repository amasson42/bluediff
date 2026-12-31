# Copy of rust-uasset

Source: [tera8m4/rust-uasset](https://github.com/tera8m4/rust-uasset), commit `a44eb3993170b358e77d2860554514831ec7a9fa` (version 0.6.0), license MIT-0.

Changes made for Bluediff:

- The command-line programs, tests and README are left out.
- `src/package.rs`: the name, import and export tables no longer reserve memory for a count that the file cannot hold. A damaged file could ask for 44 GB.
- `src/object.rs`: the "pure cast" flag is also read on `K2Node_ClassDynamicCast`, which saves it like `K2Node_DynamicCast`.
- `src/property.rs`: in files before 5.4, data too short for a property is not taken for a list of properties. The keys of some curves could not be read.
- `src/object.rs`, `src/versions.rs`, `src/render/`: the rows of curve tables are read.
- `src/object.rs`: the two ends of a `RigVMLink` are read.
- `src/structs.rs`: the variables of Niagara are read.
- `src/movie_scene.rs`: the camera cuts of a level sequence are one of its tracks. Every list of sections of a track is read, such as `AnimationSections`. The settings next to a curve are kept.
- `src/structs.rs`: `InstancedPropertyBag` is read: the parameters of state trees and PCG graphs.

To update: copy `src/` and `Cargo.toml` from the new version, apply the changes that are still needed, then run all tests.
