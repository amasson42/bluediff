//! UI widgets: the tree, what is bound to it, and its animations.

use std::collections::{HashMap, HashSet};

use rust_uasset::movie_scene::{FrameRate, Key, Section, Track};
use rust_uasset::object::Object;
use rust_uasset::property::{StructValue, Value, clean_field_name};
use rust_uasset::render::mvvm;

use crate::convert::{Source, objects};
use crate::model::{Table, Widget};
use crate::{names, table};

/// The tree itself, and how the designer shows it.
const NOISE: &[&str] = &["Slot", "Slots", "NamedSlotBindings", "DisplayLabel", "bExpandedInDesigner"];
const VISIBILITY: &[&str] = &["Visible", "Collapsed", "Hidden", "HitTestInvisible", "SelfHitTestInvisible"];

pub fn tree(src: &Source, bp: &Object, warnings: &mut Vec<String>) -> Vec<Widget> {
    let Some(tree) = src.target_of(bp, "WidgetTree") else { return vec![] };
    let mut ids: HashMap<String, String> = HashMap::new();
    if let Some(Value::Map(m)) = bp.prop("WidgetVariableNameToGuidMap") {
        ids.extend(m.iter().map(|(name, id)| (src.value(name), src.value(id))));
    }
    let mut out = vec![];
    let mut seen = HashSet::new();
    // What is still to do, the next one last: widget, ID of its parent, name of its place, the slot that holds it.
    let mut todo: Vec<(i32, String, String, Option<&Object>)> = vec![];
    let mut roots: Vec<(i32, String)> = objects(tree.prop("RootWidget")).into_iter().map(|i| (i, String::new())).collect();
    roots.extend(named_slots(src, tree));
    todo.extend(roots.into_iter().rev().map(|(i, place)| (i, String::new(), place, None)));
    while let Some((index, parent, place, slot)) = todo.pop() {
        let Some(w) = src.object(index) else { continue };
        if !seen.insert(index) {
            continue;
        }
        let name = src.name(index);
        let id = ids.get(&name).cloned().unwrap_or_else(|| name.clone());
        for o in [Some(w), slot].into_iter().flatten() {
            warnings.extend(o.errors.iter().map(|e| format!("{name}: {e}")));
        }
        let mut inside = vec![];
        for s in objects(w.prop("Slots")).into_iter().filter_map(|i| src.object(i)) {
            inside.extend(objects(s.prop("Content")).into_iter().map(|c| (c, id.clone(), s.class.clone(), Some(s))));
        }
        inside.extend(named_slots(src, w).into_iter().map(|(c, slot)| (c, id.clone(), slot, None)));
        todo.extend(inside.into_iter().rev());
        out.push(Widget {
            id,
            class: names::class(&w.class).into(),
            parent,
            place,
            slot: slot.map(|s| src.flat(&s.properties, |n| matches!(n, "Parent" | "Content"))).unwrap_or_default(),
            properties: src.flat(&w.properties, |n| NOISE.contains(&n)),
            name,
        });
    }
    out
}

/// Places with a name, that a widget made in another Blueprint offers.
fn named_slots(src: &Source, o: &Object) -> Vec<(i32, String)> {
    match o.prop("NamedSlotBindings") {
        Some(Value::Map(m)) => m.iter().filter_map(|(name, w)| Some((w.as_object()?, src.value(name)))).collect(),
        Some(Value::Array(a)) => a.iter().filter_map(|b| b.as_struct()).filter_map(|b| Some((b.get("Content")?.as_object()?, src.text(b.get("Name"))))).collect(),
        _ => vec![],
    }
}

pub fn tables(src: &Source, bp: &Object) -> Vec<Table> {
    let text = |v: Option<&Value>| src.text(v);
    let bindings = bp.prop("Bindings").and_then(|v| v.as_array()).unwrap_or(&[]).iter().filter_map(|b| b.as_struct()).map(|b| {
        let (widget, property) = (text(b.get("ObjectName")), text(b.get("PropertyName")));
        // A function, or a variable, or a path to a value inside a variable.
        let path: Vec<String> = b
            .get("SourcePath")
            .and_then(|p| p.as_struct())
            .and_then(|p| p.get("Segments"))
            .and_then(|s| s.as_array())
            .unwrap_or(&[])
            .iter()
            .filter_map(|s| Some(clean_field_name(&src.text(s.as_struct()?.get("MemberName")))))
            .filter(|s| !s.is_empty())
            .collect();
        let to = [text(b.get("FunctionName")), path.join("."), text(b.get("SourceProperty"))].into_iter().find(|s| !s.is_empty()).unwrap_or_default();
        (format!("{widget}.{property}"), vec![widget, property, to])
    });
    let bindings = Table { title: "Bindings".into(), columns: ["Widget", "Property", "Bound to"].map(String::from).into(), rows: table::unique(bindings) };
    let animations = Table {
        title: "Animations".into(),
        columns: ["Animation", "Widget", "Property", "Keys"].map(String::from).into(),
        rows: table::unique(animations(src).into_iter().map(|cells| (cells[..3].join("\n"), cells))),
    };
    let mut all = vec![bindings];
    all.extend(view_bindings(src, bp));
    all.push(animations);
    all.retain(|t| !t.rows.is_empty());
    all
}

/// What the view model plugin (MVVM) adds to a widget Blueprint.
fn view_bindings(src: &Source, bp: &Object) -> [Table; 2] {
    let list = |o: &Object, name: &str| -> Vec<StructValue> { o.prop(name).and_then(|v| v.as_array()).unwrap_or(&[]).iter().filter_map(|v| v.as_struct().cloned()).collect() };
    let (mut models, mut bindings) = (vec![], vec![]);
    for extension in bp.prop("Extensions").and_then(|v| v.as_array()).unwrap_or(&[]) {
        let Some(view) = extension.as_object().and_then(|i| src.ctx.obj(i)).and_then(|e| e.prop("BlueprintView")).and_then(|v| v.as_object()).and_then(|i| src.ctx.obj(i)) else { continue };
        let mut names = mvvm::ViewModels::new();
        for vm in list(view, "AvailableViewModels") {
            let name = src.text(vm.get("ViewModelName"));
            if let Some(Value::Guid(id)) = vm.get("ViewModelContextId") {
                names.push((*id, name.clone()));
            }
            let class = vm.get("NotifyFieldValueClass").and_then(|v| v.as_object()).map(|i| src.name(i)).unwrap_or_default();
            models.push((name.clone(), vec![name, class, src.text(vm.get("CreationType")).rsplit("::").next().filter(|s| !s.is_empty()).unwrap_or("Manual").to_string()]));
        }
        for b in list(view, "Bindings") {
            // "Target <- Value [Mode]", or "<->" for both ways.
            let line = mvvm::binding_line(&src.ctx, &names, &b);
            let (target, value) = line.split_once(" <").unwrap_or((&line, ""));
            let value = value.trim_start_matches(['-', '>', ' ']);
            let id = b.get("BindingId").map(|v| src.value(v)).unwrap_or_else(|| target.into());
            bindings.push((id, vec![target.to_string(), value.to_string()]));
        }
    }
    [
        Table { title: "View models".into(), columns: ["Name", "Class", "Creation"].map(String::from).into(), rows: table::unique(models.into_iter()) },
        Table { title: "View bindings".into(), columns: ["Target", "Value"].map(String::from).into(), rows: table::unique(bindings.into_iter()) },
    ]
}

fn animations(src: &Source) -> Vec<Vec<String>> {
    let mut out = vec![];
    for a in src.asset.widget_animations() {
        let name = a.display_label.unwrap_or(a.name);
        let length = a.scene.duration().map(|d| format!("{} s", number(d))).unwrap_or_else(|| "no end".into());
        out.push(vec![name.clone(), String::new(), "Length".into(), length]);
        let bound = a.scene.bindings.iter().flat_map(|b| {
            let widget = if b.slot.is_some() { format!("{} (slot)", b.name) } else { b.name.clone() };
            b.tracks.iter().map(move |t| (widget.clone(), t))
        });
        for (widget, track) in bound.chain(a.scene.tracks.iter().map(|t| (String::new(), t))) {
            for (property, keys) in channels(src, a.scene.tick_resolution, track) {
                out.push(vec![name.clone(), widget.clone(), property, keys]);
            }
        }
    }
    out
}

/// What a track changes over time: one line for each key.
fn channels(src: &Source, rate: FrameRate, track: &Track) -> Vec<(String, String)> {
    let title = names::readable(&track.title());
    let mut out: Vec<_> = track.sections.iter().flat_map(|s| section_channels(src, rate, &title, s)).collect();
    if out.is_empty() {
        out.push((title, "no key".into()));
    }
    out
}

/// The key of an event: the function that it calls, "Sequence_DirectorBP_C:Explode".
fn event(src: &Source, v: &Value) -> Option<String> {
    let function = src.text(v.as_struct()?.get("Ptrs")?.as_struct()?.get("Function"));
    Some(function.rsplit([':', '.']).next().filter(|f| !f.is_empty()).unwrap_or("no event").into())
}

/// The numbers of a transform, with the names that the editor has for them.
const PLACES: &[(&str, &str)] = &[
    ("Translation", "Location X"),
    ("Translation[1]", "Location Y"),
    ("Translation[2]", "Location Z"),
    ("Rotation", "Roll"),
    ("Rotation[1]", "Pitch"),
    ("Rotation[2]", "Yaw"),
    ("Scale", "Scale X"),
    ("Scale[1]", "Scale Y"),
    ("Scale[2]", "Scale Z"),
];

/// The same for one section. `title` is the name of the track.
pub fn section_channels(src: &Source, rate: FrameRate, title: &str, section: &Section) -> Vec<(String, String)> {
    let mut out = vec![];
    for c in section.channels.iter().filter(|c| c.is_animated()) {
        let value = |v: &Value| match v.as_i64().filter(|_| c.enum_name.as_deref() == Some("ESlateVisibility")).and_then(|i| VISIBILITY.get(i as usize)) {
            Some(name) => name.to_string(),
            None => event(src, v).or(v.as_f64().map(number)).unwrap_or_else(|| src.value(v)),
        };
        let key = |k: &Key| {
            let mut curve = k.curve.as_ref().map(|c| format!(", {}", c.interp.trim_start_matches("RCIM_").to_lowercase())).unwrap_or_default();
            // Only a slope that was set by hand: the engine computes the others.
            if let Some(c) = k.curve.as_ref().filter(|c| matches!(c.tangent_mode.as_str(), "RCTM_User" | "RCTM_Break")) {
                curve += &format!(" (slope {} → {})", c.arrive, c.leave);
            }
            format!("{} s: {}{curve}", number(rate.seconds(k.frame)), value(&k.value))
        };
        let mut lines: Vec<String> = c.keys.iter().map(key).collect();
        if let Some(v) = c.default.as_ref().filter(|_| lines.is_empty()) {
            lines.push(format!("always {}", value(v)));
        }
        // A colour has one curve for each part ("RedCurve"). Other curves only have a general name.
        let part = match PLACES.iter().find(|(name, _)| section.class == "MovieScene3DTransformSection" && *name == c.name) {
            Some((_, shown)) => shown.to_string(),
            None => names::readable(&c.name),
        };
        let part = match part.strip_suffix("Curve").map(str::trim) {
            Some(color @ ("Red" | "Green" | "Blue" | "Alpha")) => color,
            Some(_) => "",
            None => part.as_str(),
        };
        let name = if part.is_empty() || part == title { title.to_string() } else { format!("{title}, {part}") };
        out.push((name, lines.join("\n")));
    }
    out
}

/// At most four digits after the point: times are stored in ticks, which are never exact.
pub fn number(v: f64) -> String {
    let text = format!("{v:.4}");
    match text.trim_end_matches('0').trim_end_matches('.') {
        "" | "-0" => "0".into(),
        s => s.to_string(),
    }
}
