//! What a Blueprint changes in the components that it inherits, and its timelines.

use std::collections::HashSet;

use rust_uasset::object::Object;
use rust_uasset::property::Value;

use crate::convert::{Source, objects};
use crate::model::{Component, Curve, Entry, Table};
use crate::{actor, data, names, table};

const TIMELINE_NOISE: &[&str] = &[
    "EventTracks", "FloatTracks", "VectorTracks", "LinearColorTracks", "TimelineGuid", "VariableName", "DirectionPropertyName", "UpdateFunctionName", "FinishedFunctionName", "TrackDisplayOrder", "MetaDataArray",
];

/// The objects that the class defaults hold for the components of the C++ class.
pub fn native<'a>(src: &Source<'a>, defaults: Option<&Object>) -> Vec<&'a Object> {
    let Some(defaults) = defaults else { return vec![] };
    src.asset.objects.iter().filter(|o| src.asset.package.outer_of(o.index) == defaults.index && o.class.contains("Component")).collect()
}

pub fn settings(src: &Source, o: &Object, own: &HashSet<i32>) -> Vec<Entry> {
    let mut all = src.flat_with_own(o, own, |n| n == "AttachParent" || actor::NOISE.contains(&n));
    all.retain(|e| !e.name.rsplit('.').next().is_some_and(|n| actor::NOISE.contains(&n)));
    all
}

/// The components of the C++ class, then those of the Blueprint that this one is made from. Only what is different from
/// the parent is in the file.
pub fn inherited(src: &Source, defaults: Option<&Object>, generated: Option<&Object>) -> Vec<Component> {
    let native = native(src, defaults);
    let own: HashSet<i32> = native.iter().chain(&defaults).map(|o| o.index).collect();
    // People know "CharacterMovement", the name of the variable, better than "CharMoveComp".
    let name = |i: i32| {
        let variable = defaults.and_then(|d| d.properties.iter().find(|p| p.name != "RootComponent" && p.value.as_object() == Some(i)));
        variable.map(|p| p.display_name()).unwrap_or_else(|| src.name(i))
    };
    let mut out: Vec<Component> = native
        .iter()
        .map(|o| Component {
            id: src.name(o.index),
            name: format!("{} (inherited)", name(o.index)),
            class: names::class(&o.class).into(),
            parent: o.prop("AttachParent").and_then(|v| v.as_object()).filter(|i| *i != 0).map(name).unwrap_or_default(),
            properties: settings(src, o, &own),
        })
        .collect();
    out.sort_by(|a, b| a.name.cmp(&b.name));

    let handler = generated.and_then(|g| src.target_of(g, "InheritableComponentHandler").or_else(|| src.asset.objects.iter().find(|o| o.class == "InheritableComponentHandler" && src.asset.package.outer_of(o.index) == g.index)));
    let records = handler.and_then(|h| h.prop("Records")).and_then(|v| v.as_array()).unwrap_or(&[]);
    for r in records.iter().filter_map(|r| r.as_struct()) {
        let Some(key) = r.get("ComponentKey").and_then(|k| k.as_struct()) else { continue };
        let template = r.get("ComponentTemplate").and_then(|v| v.as_object()).and_then(|i| src.object(i));
        out.push(Component {
            id: src.text(key.get("AssociatedGuid")),
            name: format!("{} (inherited)", src.text(key.get("SCSVariableName"))),
            class: names::class(&r.get("ComponentClass").and_then(|v| v.as_object()).map(|i| src.name(i)).unwrap_or_default()).into(),
            parent: String::new(),
            properties: template.map(|t| settings(src, t, &HashSet::from([t.index]))).unwrap_or_default(),
        });
    }
    out
}

/// The kinds of tracks: the list, the name for people, the curve, and its axes.
const TRACKS: [(&str, &str, &str, &str); 4] = [
    ("EventTracks", "Event", "CurveKeys", ""),
    ("FloatTracks", "Float", "CurveFloat", ""),
    ("VectorTracks", "Vector", "CurveVector", "XYZ"),
    ("LinearColorTracks", "Color", "CurveLinearColor", "RGBA"),
];

/// The timelines, with their names.
fn all_timelines<'a>(src: &Source<'a>, bp: &Object) -> Vec<(String, &'a Object)> {
    let named = |t: &'a Object| {
        let name = src.text(t.prop("VariableName"));
        (if name.is_empty() { src.name(t.index).trim_end_matches("_Template").into() } else { name }, t)
    };
    objects(bp.prop("Timelines")).into_iter().filter_map(|i| src.object(i)).map(named).collect()
}

/// The curves of the tracks, to draw. Those of an event track only say when.
pub fn timeline_curves(src: &Source, bp: &Object) -> Vec<Curve> {
    let mut out = vec![];
    for (name, t) in all_timelines(src, bp) {
        for (list, _, curve, _) in &TRACKS[1..] {
            for track in t.prop(list).and_then(|v| v.as_array()).unwrap_or(&[]).iter().filter_map(|t| t.as_struct()) {
                let Some(o) = track.get(curve).and_then(|v| v.as_object()).and_then(|i| src.object(i)) else { continue };
                out.extend(data::track_curves(src, o, "Timelines", &format!("{name} · {}", src.text(track.get("TrackName")))));
            }
        }
    }
    out
}

/// One row for the settings of each timeline, and one for each of its tracks.
pub fn timelines(src: &Source, bp: &Object) -> Option<Table> {
    let mut rows = vec![];
    for (name, t) in all_timelines(src, bp) {
        let settings: Vec<String> = src.flat(&t.properties, |n| TIMELINE_NOISE.contains(&n)).into_iter().map(|e| format!("{}: {}", e.name, e.value)).collect();
        rows.push((name.clone(), vec![name.clone(), String::new(), "Settings".into(), settings.join("\n")]));
        for (list, kind, curve, axes) in TRACKS {
            for track in t.prop(list).and_then(|v| v.as_array()).unwrap_or(&[]).iter().filter_map(|t| t.as_struct()) {
                let title = src.text(track.get("TrackName"));
                rows.push((format!("{name} {kind} {title}"), vec![name.clone(), title, kind.into(), curve_text(src, track.get(curve), axes)]));
            }
        }
    }
    if rows.is_empty() { None } else { Some(Table { title: "Timelines".into(), columns: ["Timeline", "Track", "Type", "Value"].map(String::from).into(), rows: table::unique(rows.into_iter()) }) }
}

/// The keys of a curve, one line each. A curve that is an asset of its own only has its name here.
fn curve_text(src: &Source, curve: Option<&Value>, axes: &str) -> String {
    let Some(o) = curve.and_then(|v| v.as_object()).and_then(|i| src.object(i)) else { return src.text(curve) };
    let mut lines = vec![];
    for e in src.flat(&o.properties, |n| n == "AssetImportData") {
        let (place, field) = e.name.split_once('.').unwrap_or((e.name.as_str(), ""));
        // The three curves of a vector are "FloatCurves", "FloatCurves[1]" and "FloatCurves[2]".
        let number = place.split(['[', ']']).nth(1).and_then(|n| n.parse().ok()).unwrap_or(0);
        let axis = axes.chars().nth(number).map(|c| format!("{c} ")).unwrap_or_default();
        match field {
            "Keys" => lines.extend(e.value.lines().map(|l| format!("{axis}{l}"))),
            _ => lines.push(format!("{axis}{}: {}", if field.is_empty() { place } else { field }, e.value)),
        }
    }
    lines.join("\n")
}
