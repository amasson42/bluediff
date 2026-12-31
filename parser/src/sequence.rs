//! Level sequences, and the other assets with a timeline: a tree of objects, tracks and sections.

use std::collections::{HashMap, HashSet};

use rust_uasset::movie_scene::{Bound, BoundKind, Ease, FrameRate, MovieScene, Section, Track, read_movie_scene};
use rust_uasset::object::Object;

use crate::convert::{Source, objects};
use crate::model::{Entry, Table, Widget};
use crate::widget::{number, section_channels};
use crate::{names, table};

const NOISE: &[&str] = &["MovieScene", "MetaDataObjects", "Signature", "BindingReferences", "ObjectReferences", "PossessedObjects", "DirectorBlueprint", "DirectorClass", "ThumbnailInfo", "AssetUserData"];
const PART_NOISE: &[&str] = &[
    "Signature", "EvaluationField", "EvaluationFieldGuid", "EvaluationFieldVersion", "ObjectGuid", "UniqueTrackName", "SortingOrder", "BlendType", "RowIndex", "OverlapPriority", "TrackRowMetadata", "TrackTint", "SectionToKey", "ColorTint",
    "TrackRowDisplayNames", "TimecodeSource", "bLocked", "EvalTemplate",
];
/// The object keeps these for the editor window, or they come from where it is spawned.
const TEMPLATE_NOISE: &[&str] = &["RootComponent", "InstanceComponents", "BlueprintCreatedComponents", "CreationMethod", "ActorLabel", "FolderPath", "ActorGuid", "SpawnCollisionHandlingMethod", "bRunningUserConstructionScript"];

pub fn is_sequence(src: &Source, o: &Object) -> bool {
    o.class != "WidgetAnimation" && src.target_of(o, "MovieScene").is_some_and(|m| m.class == "MovieScene")
}

/// The events of a sequence are in a Blueprint of its own.
pub fn director<'a>(src: &Source<'a>, o: &Object) -> Option<&'a Object> {
    src.target_of(o, "DirectorBlueprint")
}

fn scene(src: &Source, o: &Object) -> Option<MovieScene> {
    read_movie_scene(&src.asset.package, &src.asset.objects, src.target_of(o, "MovieScene")?.index, &[])
}

fn entry(name: &str, value: String) -> Entry {
    Entry { name: name.into(), value }
}

pub fn tables(src: &Source, o: &Object) -> Vec<Table> {
    let Some(scene) = scene(src, o) else { return vec![] };
    let rate = scene.tick_resolution;
    let mut settings = vec![];
    if let Some(range) = scene.playback_range {
        settings.extend([entry("Start", time(rate, range.lower)), entry("End", time(rate, range.upper))]);
    }
    settings.push(entry("Frames per second", number(scene.display_rate.fps())));
    settings.extend(src.flat_with_inner(o, |n| NOISE.contains(&n)));
    let marks = Table {
        title: "Marked frames".into(),
        columns: ["Label", "Time"].map(String::from).into(),
        rows: table::unique(scene.marked_frames.iter().map(|(frame, label)| (label.clone(), vec![label.clone(), format!("{} s", number(rate.seconds(*frame)))]))),
    };
    let mut all = vec![table::settings(settings), marks];
    all.retain(|t| !t.rows.is_empty());
    all
}

fn time(rate: FrameRate, b: Bound) -> String {
    if b.kind == BoundKind::Open { "no limit".into() } else { format!("{} s", number(rate.seconds(b.frame))) }
}

pub fn tree(src: &Source, o: &Object) -> Vec<Widget> {
    let Some(scene) = scene(src, o) else { return vec![] };
    let mut items = vec![];
    let all: HashMap<String, String> = scene.bindings.iter().map(|b| (b.guid.to_string(), b.name.clone())).collect();
    let movie = src.target_of(o, "MovieScene");
    let spawned: HashMap<String, i32> = movie
        .and_then(|m| m.prop("Spawnables"))
        .and_then(|v| v.as_array())
        .unwrap_or(&[])
        .iter()
        .filter_map(|v| v.as_struct())
        .filter_map(|s| Some((src.text(s.get("Guid")), objects(s.get("ObjectTemplate")).first().copied()?)))
        .collect();
    for b in &scene.bindings {
        let id = b.guid.to_string();
        let template = spawned.get(&id).and_then(|i| src.object(*i));
        let mut properties = vec![];
        if let Some(t) = template {
            properties.push(entry("Spawned", "true".into()));
            let elsewhere = HashSet::from([t.index]);
            properties.extend(src.flat_with_own(t, &elsewhere, |n| TEMPLATE_NOISE.contains(&n)).into_iter().filter(|e| !e.name.ends_with("ComponentVelocity")));
        }
        let class = template.map(|t| t.class.clone()).or(b.class.clone()).unwrap_or_default();
        items.push(Widget {
            id: id.clone(),
            name: b.name.clone(),
            class: names::readable(names::class(&class)),
            parent: b.parent.map(|p| p.to_string()).filter(|p| all.contains_key(p)).unwrap_or_default(),
            place: String::new(),
            slot: vec![],
            properties,
        });
    }
    let bound = scene.bindings.iter().flat_map(|b| b.tracks.iter().map(|t| (b.guid.to_string(), t)));
    for (parent, t) in scene.tracks.iter().map(|t| (String::new(), t)).chain(bound) {
        track(src, scene.tick_resolution, parent, t, &all, &mut items);
    }
    items
}

fn track(src: &Source, rate: FrameRate, parent: String, t: &Track, bindings: &HashMap<String, String>, items: &mut Vec<Widget>) {
    let kind = names::readable(t.class.trim_start_matches("MovieScene").trim_end_matches("Track"));
    let title = match &t.display_name {
        Some(name) => name.clone(),
        None => t.property_path.as_deref().map(names::readable).unwrap_or_else(|| kind.clone()),
    };
    let id = src.name(t.index);
    items.push(Widget { id: id.clone(), name: title.clone(), class: format!("{kind} track"), parent, place: String::new(), slot: vec![], properties: src.flat(&t.extra_props, |n| PART_NOISE.contains(&n)) });
    for s in &t.sections {
        let mut properties = settings(src, rate, s);
        for e in &mut properties {
            // An ID says nothing to people.
            if let Some(name) = bindings.get(&e.value) {
                e.value = name.clone();
            }
        }
        properties.extend(section_channels(src, rate, &title, s).into_iter().map(|(name, value)| Entry { name: name.strip_prefix(&format!("{title}, ")).unwrap_or(&name).to_string(), value }));
        // What plays in this section is its best name.
        let content = properties.iter().find(|e| ["Animation", "SubSequence", "Sound", "CameraBindingID.Guid", "MediaSource"].iter().any(|n| e.name.ends_with(n)) && e.value != "None");
        let name = content.map(|e| e.value.rsplit(['.', '/']).next().unwrap_or_default().to_string()).filter(|n| !n.is_empty()).unwrap_or_else(|| "Section".into());
        items.push(Widget { id: format!("{id}/{}", src.name(s.index)), name, class: "Section".into(), parent: id.clone(), place: String::new(), slot: vec![], properties });
    }
}

fn settings(src: &Source, rate: FrameRate, s: &Section) -> Vec<Entry> {
    let range = s.effective_range();
    let mut out = vec![entry("Start", time(rate, range.lower)), entry("End", time(rate, range.upper))];
    let ease = |e: &Ease| format!("{} s, {}", number(rate.seconds(e.duration)), e.function.as_deref().unwrap_or("linear"));
    out.extend(s.ease_in.as_ref().map(|e| entry("Ease in", ease(e))));
    out.extend(s.ease_out.as_ref().map(|e| entry("Ease out", ease(e))));
    out.extend(src.flat(&s.extra_props, |n| PART_NOISE.contains(&n)));
    out
}
