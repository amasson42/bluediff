//! Actors of a level that are saved in a file each, as levels do since Unreal Engine 5.0, and the folders of the Outliner.
//! The file has a name made of random letters, so the label that people see in the editor matters most.

use std::collections::HashSet;

use rust_uasset::object::Object;

use crate::convert::Source;
use crate::model::{Entry, Table};
use crate::{names, table};

/// What the engine computes, or that only says how the file was made.
pub const NOISE: &[&str] = &[
    "ActorGuid", "ActorLabel", "ActorInstanceGuid", "ActorContentBundleGuid", "FolderLabel", "RootComponent", "InstanceComponents", "BlueprintCreatedComponents", "AssetImportData",
    "CreationMethod", "UCSSerializationIndex", "UCSModifiedProperties", "bNetAddressable", "LightingGuid", "LightGuid", "StateId", "MapBuildDataId", "VisibilityId",
    "StaticMeshDerivedDataKey", "StaticMeshImportVersion", "MaterialStreamingRelativeBoxes", "StreamingTextureData", "bIsValidTextureStreamingBuiltData",
    "bIsActorTextureStreamingBuiltData", "PackedTextureStreamingQualityLevelFeatureLevel", "CachedLocalBox", "PhysicalMaterialHash", "CollisionHash", "HLODHash",
];

/// The actor, or the folder, that a file of a level is for.
pub fn find<'a>(src: &Source<'a>) -> Option<&'a Object> {
    let pkg = &src.asset.package;
    let in_level = |o: &&Object| {
        let outer = pkg.outer_of(o.index);
        outer < 0 && pkg.class_name(outer) == "Level"
    };
    src.asset.objects.iter().filter(in_level).max_by_key(|o| pkg.exports[o.index as usize - 1].is_asset)
}

/// The name in the Outliner.
pub fn label(src: &Source, o: &Object) -> String {
    let label = src.text(o.prop(if o.class == "ActorFolder" { "FolderLabel" } else { "ActorLabel" }));
    if label.is_empty() { src.name(o.index) } else { label }
}

/// The settings of the actor, then those of each of its components.
pub fn tables(src: &Source, actor: &Object) -> Vec<Table> {
    let pkg = &src.asset.package;
    let mut parts: Vec<&Object> = src.asset.objects.iter().filter(|o| pkg.outer_of(o.index) == actor.index && o.class.contains("Component")).collect();
    parts.sort_by_key(|o| src.name(o.index));
    // Each one has its own table: a setting that refers to it only gives its name.
    let own: HashSet<i32> = parts.iter().map(|o| o.index).chain([actor.index]).collect();

    let level = pkg.obj_path(pkg.outer_of(actor.index));
    let mut settings = vec![
        Entry { name: "Label".into(), value: label(src, actor) },
        Entry { name: "Class".into(), value: names::class(&actor.class).into() },
        Entry { name: "Level".into(), value: level.split(['.', ':']).next().unwrap_or_default().into() },
    ];
    let is_own = |o: &Object, name: &str| o.prop(name).and_then(|v| v.as_object()).is_some_and(|i| own.contains(&i));
    settings.extend(src.flat_with_own(actor, &own, |n| NOISE.contains(&n) || is_own(actor, n)));
    if !parts.is_empty() {
        let list: Vec<String> = parts.iter().map(|o| format!("{} ({})", src.name(o.index), names::class(&o.class))).collect();
        settings.push(Entry { name: "Components".into(), value: list.join("\n") });
    }
    let mut all = vec![table::settings(settings)];
    // A landscape has hundreds of them, and what they hold is computed from its height map.
    for o in parts.into_iter().filter(|o| !o.class.starts_with("Landscape")) {
        let mut t = table::settings(src.flat_with_own(o, &own, |n| NOISE.contains(&n)));
        t.title = src.name(o.index);
        all.push(t);
    }
    all.retain(|t| !t.rows.is_empty());
    all
}
