//! Levels: the actors that are saved in the file of the map, the settings of the world, the levels inside it, and the
//! level Blueprint.

use std::collections::{HashMap, HashSet};

use rust_uasset::object::Object;
use rust_uasset::property::Value;

use crate::actor;
use crate::convert::{Source, objects};
use crate::model::{Entry, Table, Widget};
use crate::{names, table};

/// Where an animation was at the time of the save.
const MOMENT: &[&str] = &["AccumulatedTime", "CachedFrameIndex"];
const WORLD_NOISE: &[&str] = &["BookmarkArray", "Bookmarks", "LastBookmarkClass", "NumMappedBookmarks", "NumUnmappedBookmarks", "LevelInstancePivotOffset", "PackedLightAndShadowMapTextureSize"];

fn level<'a>(src: &Source<'a>, world: &Object) -> Option<&'a Object> {
    src.asset.objects.iter().find(|o| o.class == "Level" && src.asset.package.outer_of(o.index) == world.index)
}

pub fn blueprint<'a>(src: &Source<'a>, world: &Object) -> Option<&'a Object> {
    src.target_of(level(src, world)?, "LevelScriptBlueprint")
}

fn actors<'a>(src: &Source<'a>, world: &Object) -> Vec<&'a Object> {
    let Some(level) = level(src, world) else { return vec![] };
    let script = src.target_of(level, "LevelScriptActor").map(|o| o.index);
    let is_true = |o: &Object, name: &str| matches!(o.prop(name), Some(Value::Bool(true)));
    let is_actor = |o: &&Object| {
        src.asset.package.outer_of(o.index) == level.index
            && (o.prop("ActorLabel").is_some() || o.prop("RootComponent").is_some())
            && o.class != "WorldSettings"
            && Some(o.index) != script
            // Every level has a brush that the editor builds others with.
            && !(o.class == "Brush" && is_true(o, "bNotForClientOrServer"))
    };
    let mut all: Vec<&Object> = src.asset.objects.iter().filter(is_actor).collect();
    // The order in the file means nothing.
    all.sort_by_key(|o| (actor::label(src, o).to_lowercase(), src.name(o.index)));
    all
}

pub fn tree(src: &Source, world: &Object) -> Vec<Widget> {
    let pkg = &src.asset.package;
    let actors = actors(src, world);
    let mut parts: HashMap<i32, Vec<&Object>> = HashMap::new();
    for o in src.asset.objects.iter().filter(|o| o.class.contains("Component")) {
        parts.entry(pkg.outer_of(o.index)).or_default().push(o);
    }
    let own: HashSet<i32> = actors.iter().map(|a| a.index).chain(parts.values().flatten().map(|o| o.index)).collect();
    let names: HashMap<i32, String> = actors.iter().map(|a| (a.index, src.name(a.index))).collect();
    actors
        .iter()
        .map(|a| {
            let mut properties = vec![];
            let folder = src.text(a.prop("FolderPath"));
            if !folder.is_empty() {
                properties.push(Entry { name: "Folder".into(), value: folder });
            }
            let is_own = |name: &str| a.prop(name).and_then(|v| v.as_object()).is_some_and(|i| own.contains(&i) && !names.contains_key(&i));
            properties.extend(src.flat_with_own(a, &own, |n| actor::NOISE.contains(&n) || n == "FolderPath" || is_own(n)));
            let mut mine = parts.get(&a.index).cloned().unwrap_or_default();
            mine.sort_by_key(|o| src.name(o.index));
            // A landscape has hundreds of them, and what they hold is computed from its height map.
            // A timeline is in the Blueprint of the actor.
            for c in mine.iter().filter(|c| !c.class.starts_with("Landscape") && c.class != "TimelineComponent") {
                let name = src.name(c.index);
                properties.extend(src.flat_with_own(c, &own, |n| actor::NOISE.contains(&n) || MOMENT.contains(&n)).into_iter().map(|e| Entry { name: format!("{name}.{}", e.name), value: e.value }));
            }
            // The engine makes these links from the Blueprint of the actor, and the corners of a brush from its size.
            properties.retain(|e| !e.value.contains("BndEvt__") && !["BrushBuilder.Vertices", "BrushBuilder.Polys"].iter().any(|n| e.name.starts_with(n)));
            // An actor that is attached to another one moves with it.
            let above = src.target_of(a, "RootComponent").and_then(|r| src.target_of(r, "AttachParent")).map(|p| pkg.outer_of(p.index)).filter(|i| *i != a.index);
            Widget {
                id: src.name(a.index),
                name: actor::label(src, a),
                class: names::readable(names::class(&a.class)),
                parent: above.and_then(|i| names.get(&i)).cloned().unwrap_or_default(),
                place: String::new(),
                slot: vec![],
                properties,
            }
        })
        .collect()
}

pub fn tables(src: &Source, world: &Object) -> Vec<Table> {
    let settings = level(src, world).and_then(|l| src.target_of(l, "WorldSettings"));
    let mut settings = table::settings(settings.map(|o| src.flat_with_inner(o, |n| actor::NOISE.contains(&n) || WORLD_NOISE.contains(&n))).unwrap_or_default());
    settings.title = "World settings".into();
    let levels = objects(world.prop("StreamingLevels")).into_iter().filter_map(|i| src.object(i)).map(|l| {
        let name = src.text(l.prop("WorldAsset").or(l.prop("PackageNameToLoad")));
        let all = src.flat(&l.properties, |n| matches!(n, "WorldAsset" | "PackageNameToLoad" | "LevelColor" | "FolderPath"));
        let all: Vec<String> = all.into_iter().map(|e| format!("{}: {}", e.name, e.value)).collect();
        (name.clone(), vec![name.split('.').next().unwrap_or_default().into(), names::readable(&l.class), all.join("\n")])
    });
    let levels = Table { title: "Levels inside".into(), columns: ["Level", "Loaded by", "Settings"].map(String::from).into(), rows: table::unique(levels) };
    let mut all = vec![settings, levels];
    all.retain(|t| !t.rows.is_empty());
    all
}

/// What the actors of this file do not say.
pub fn notes(src: &Source, world: &Object) -> Vec<String> {
    let mut out = vec![];
    let external = level(src, world).is_some_and(|l| matches!(l.prop("bUseExternalActors"), Some(Value::Bool(true)))) || src.asset.objects.iter().any(|o| o.class == "WorldPartition");
    if external {
        out.push("Each actor of this level is saved in a file of its own, in the folder __ExternalActors__.".into());
    }
    if src.asset.objects.iter().any(|o| o.class.starts_with("Landscape") && o.undecoded > 0) {
        out.push("The shape of the landscape is not compared.".into());
    }
    out
}
