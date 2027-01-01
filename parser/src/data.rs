//! Assets that hold only data: structures, enumerations, curves, string tables, and data assets of any class.

use std::collections::HashSet;

use rust_uasset::object::{Extra, Object, StringTable};
use rust_uasset::package::Package;
use rust_uasset::property::{Property, StructValue, Value};

use crate::convert::Source;
use crate::model::{self, CurveKey, Entry, Shape, Table};
use crate::{names, table};

/// IDs that change each time, links to the editor's own data, and the class, which has its own line.
const NOISE: &[&str] = &["AssetImportData", "ThumbnailInfo", "StateId", "NativeClass", "KeyHandlesToIndices"];
/// What makes an asset more than its settings. Its editor shows a graph or a timeline, that a list of settings would hide.
const NOT_DATA: &[&str] = &["Graph", "GraphNode", "MovieScene", "StateTreeState"];

pub fn is_data(src: &Source, o: &Object) -> bool {
    match o.class.as_str() {
        "UserDefinedStruct" | "UserDefinedEnum" | "CurveTable" | "CompositeCurveTable" | "StringTable" => true,
        // Projects have data assets of their own classes, and the file does not say what a class is made from.
        // So the content decides: settings, all of them read, and nothing else.
        _ => {
            src.asset.package.exports[o.index as usize - 1].is_asset
                && o.extras.is_empty()
                && o.errors.is_empty()
                && o.undecoded == 0
                && !src.asset.objects.iter().any(|o| NOT_DATA.iter().any(|c| o.class.ends_with(c)))
        }
    }
}

pub fn tables(src: &Source, o: &Object) -> Vec<Table> {
    let mut all = match o.class.as_str() {
        "UserDefinedStruct" => structure(src, o),
        "UserDefinedEnum" => enumeration(src, o),
        "CurveTable" | "CompositeCurveTable" => curve_table(src, o),
        "CurveFloat" | "CurveVector" | "CurveLinearColor" => curve(src, o),
        "StringTable" => o.extras.iter().find_map(|e| if let Extra::StringTable(t) = e { Some(string_table(t)) } else { None }).unwrap_or_default(),
        _ => {
            let mut settings = vec![Entry { name: "Class".into(), value: names::class(&o.class).into() }];
            settings.extend(src.flat_with_inner(o, |n| NOISE.contains(&n)));
            // Each parameter has a name, and an ID that says nothing to people.
            settings.retain(|e| o.class != "MaterialParameterCollection" || !e.name.ends_with(".Id"));
            vec![table::settings(settings)]
        }
    };
    all.retain(|t| !t.rows.is_empty());
    all
}

fn table(title: &str, columns: &[&str], rows: impl Iterator<Item = (String, Vec<String>)>) -> Table {
    Table { title: title.into(), columns: columns.iter().map(|c| c.to_string()).collect(), rows: table::unique(rows) }
}

// --- Structures and enumerations -------------------------------------------------------------------------------

fn structure(src: &Source, o: &Object) -> Vec<Table> {
    let defaults = o.struct_info().map(|s| s.defaults.as_slice()).unwrap_or_default();
    let editor = src.target_of(o, "EditorData");
    let fields = editor.and_then(|e| e.prop("VariablesDescriptions")).and_then(|v| v.as_array()).unwrap_or(&[]).iter().filter_map(|v| v.as_struct()).map(|f| {
        let text = |name: &str| src.text(f.get(name));
        let stored = defaults.iter().find(|p| Some(p.name.as_str()) == f.get("VarName").and_then(|n| n.as_str()));
        let mut settings = vec![];
        for (label, field) in [("Not editable on instances", "bDontEditOnInstance"), ("Save game", "bEnableSaveGame"), ("Multi-line text", "bEnableMultiLineText"), ("3D widget", "bEnable3dWidget")] {
            if f.get(field).and_then(|v| v.as_bool()) == Some(true) {
                settings.push(format!("{label} = true"));
            }
        }
        if !text("ToolTip").is_empty() {
            settings.push(format!("Tooltip = {}", text("ToolTip")));
        }
        if let Some(Value::Map(m)) = f.get("MetaData") {
            settings.extend(m.iter().map(|(k, v)| format!("{} = {}", src.value(k), src.value(v))));
        }
        let kind = field_type(src, f);
        let default = stored.map(|p| table::cell(src, &p.value)).unwrap_or_else(|| plain_text(&text("DefaultValue")));
        // As in every other asset.
        let default = if default.starts_with("NewEnumerator") { format!("{kind}::{default}") } else { default };
        // The ID stays the same when the field gets another name.
        (text("VarGuid"), vec![text("FriendlyName"), kind, default, settings.join("\n")])
    });
    vec![table("Fields", &["Name", "Type", "Default", "Settings"], fields), about(src.text(editor.and_then(|e| e.prop("ToolTip"))))]
}

/// `NSLOCTEXT("space", "key", "Hello")` → `Hello`.
fn plain_text(value: &str) -> String {
    let text = value.strip_prefix("NSLOCTEXT(").and_then(|v| v.strip_suffix("\")")).and_then(|v| v.splitn(3, "\", \"").nth(2));
    text.map_or(value.to_string(), |t| t.replace("\\\"", "\"").replace("\\n", "\n"))
}

/// Written like the type of a variable in a Blueprint.
fn field_type(src: &Source, f: &StructValue) -> String {
    let one = |f: &StructValue, prefix: &str| {
        let text = |name: &str| src.text(f.get(&format!("{prefix}{name}")));
        let (category, sub, object) = (text("Category"), text("SubCategory"), text("SubCategoryObject"));
        let object = object.rsplit(['.', '/', ':']).next().map(names::class).filter(|s| !s.is_empty()).map(String::from);
        match (category.as_str(), object) {
            ("object" | "struct" | "byte" | "enum", Some(object)) => object,
            ("softobject", object) => format!("soft:{}", object.unwrap_or_else(|| "Object".into())),
            ("class" | "softclass" | "interface", object) => format!("{category}:{}", object.unwrap_or_else(|| "Object".into())),
            ("real", _) if !sub.is_empty() => sub,
            _ => category,
        }
    };
    let base = one(f, "");
    match src.text(f.get("ContainerType")).rsplit("::").next().unwrap_or_default() {
        kind @ ("Array" | "Set") => format!("{kind}<{base}>"),
        "Map" => format!("Map<{base}, {}>", f.get("PinValueType").and_then(|v| v.as_struct()).map(|v| one(v, "Terminal")).unwrap_or_default()),
        _ => base,
    }
}

fn enumeration(src: &Source, o: &Object) -> Vec<Table> {
    let values = o.extras.iter().find_map(|e| if let Extra::Enum(v) = e { Some(v.as_slice()) } else { None }).unwrap_or_default();
    let shown: Vec<(String, String)> = match o.prop("DisplayNameMap") {
        Some(Value::Map(m)) => m.iter().map(|(k, v)| (src.value(k), src.value(v))).collect(),
        _ => vec![],
    };
    let tooltips = metadata(src, o);
    // The last one is the engine's own: how many there are.
    let rows = values.iter().take(values.len().saturating_sub(1)).map(|(full, number)| {
        let name = full.rsplit("::").next().unwrap_or(full);
        let label = shown.iter().find(|(k, _)| k == name).map_or(name, |(_, v)| v);
        let tooltip = tooltips.iter().find(|(k, _)| k.strip_suffix(".ToolTip") == Some(name)).map(|(_, v)| v.clone()).unwrap_or_default();
        // Other files, and their graphs, use the internal name.
        (name.to_string(), vec![label.to_string(), number.to_string(), name.to_string(), tooltip])
    });
    vec![table("Values", &["Name", "Number", "Internal name", "Tooltip"], rows), about(src.text(o.prop("EnumDescription")))]
}

/// A file has the package of each asset that it uses in its list of names, and "E_Color::NewEnumerator1" for a value.
/// Nodes refer to the enumeration itself.
pub fn used_enums(package: &Package) -> Vec<String> {
    let mut used: HashSet<&str> = package.names.iter().filter_map(|n| n.split_once("::NewEnumerator")).map(|(name, _)| name).collect();
    used.extend(package.imports.iter().filter(|i| i.class_name == "UserDefinedEnum").map(|i| i.object_name.as_str()));
    let own = package.exports.iter().map(|e| e.object_name.as_str()).collect::<HashSet<_>>();
    let is_used = |path: &&String| path.starts_with('/') && path.rsplit_once('/').is_some_and(|(_, name)| used.contains(name) && !own.contains(name));
    let mut out: Vec<String> = package.names.iter().filter(is_used).cloned().collect();
    out.sort();
    out.dedup();
    out
}

fn about(description: String) -> Table {
    table::settings(if description.is_empty() { vec![] } else { vec![Entry { name: "Description".into(), value: description }] })
}

/// What the editor keeps about an object, in the file or in an object of the file depending on the engine.
fn metadata<'a>(src: &Source<'a>, o: &Object) -> &'a [(String, String)] {
    let inside = src.asset.objects.iter().flat_map(|o| &o.extras).filter_map(|e| if let Extra::MetaData(m) = e { Some(m) } else { None });
    let path = src.asset.package.ref_string(o.index);
    src.asset.package.metadata.iter().chain(inside).flat_map(|m| &m.objects).find(|(p, _)| *p == path).map(|(_, m)| m.as_slice()).unwrap_or_default()
}

// --- String tables ---------------------------------------------------------------------------------------------

fn string_table(t: &StringTable) -> Vec<Table> {
    let rows = t.entries.iter().map(|e| {
        let more = t.metadata_of(&e.key).unwrap_or_default().iter().map(|(name, value)| format!("{name} = {value}"));
        let notes: Vec<String> = Some(e.dev_notes.clone()).filter(|n| !n.is_empty()).into_iter().chain(more).collect();
        (e.key.clone(), vec![e.key.clone(), e.source.clone(), notes.join("\n")])
    });
    let settings = Some(&t.namespace).filter(|n| !n.is_empty()).map(|n| Entry { name: "Namespace".into(), value: n.clone() });
    vec![table("Texts", &["Key", "Text", "Notes"], rows), table::settings(settings.into_iter().collect())]
}

// --- Curves ----------------------------------------------------------------------------------------------------

const KEY_COLUMNS: &[&str] = &["Time", "Value", "Interpolation", "Arrive tangent", "Leave tangent"];

/// A key as the cells of a row: time, value, interpolation, and the tangents that somebody set.
fn key_cells(src: &Source, key: &StructValue, interpolation: &str) -> [String; 5] {
    let text = |name: &str| src.text(key.get(name));
    let stored = src.text(key.get("InterpMode"));
    let interpolation = if stored.is_empty() { interpolation.to_string() } else { interpolation_name(&stored) };
    let number = |name: &str| key.get(name).and_then(|v| v.as_i64()).unwrap_or(0);
    // The engine computes the other tangents from the keys around this one.
    let mode = ["automatic", "user", "break", "none", "smart automatic"].get(number("TangentMode") as usize).copied().unwrap_or("other");
    let cubic = interpolation == "Cubic";
    let tangent = |side: &str, weight: i64| {
        if !cubic || !matches!(mode, "user" | "break") {
            return String::new();
        }
        let weighted = number("TangentWeightMode") & weight != 0;
        format!("{}{}", text(&format!("{side}Tangent")), if weighted { format!(", weight {}", text(&format!("{side}TangentWeight"))) } else { String::new() })
    };
    let (arrive, leave) = (tangent("Arrive", 1), tangent("Leave", 2));
    [text("Time"), text("Value"), if cubic { format!("Cubic ({mode})") } else { interpolation }, arrive, leave]
}

/// "RCIM_Linear" → "Linear". Curves that do not say it are linear.
fn interpolation_name(stored: &str) -> String {
    let name = stored.rsplit("::").next().unwrap_or(stored);
    let name = name.strip_prefix("RCIM_").unwrap_or(name);
    if name.is_empty() { "Linear".into() } else { name.into() }
}

/// The keys of a curve inside a setting, one line each.
pub fn key_lines(src: &Source, keys: &[Value]) -> Option<String> {
    let line = |v: &Value| {
        let key = v.as_struct().filter(|s| s.type_name == "RichCurveKey" || s.type_name == "SimpleCurveKey")?;
        let [time, value, interpolation, arrive, leave] = key_cells(src, key, "");
        let tangents = if arrive.is_empty() { String::new() } else { format!(", {arrive} → {leave}") };
        Some(format!("{time}: {value}{}{tangents}", if interpolation.is_empty() { String::new() } else { format!(", {interpolation}") }))
    };
    if keys.is_empty() { None } else { keys.iter().map(line).collect::<Option<Vec<_>>>().map(|l| l.join("\n")) }
}

struct Curve<'a> {
    name: String,
    properties: &'a [Property],
}

impl<'a> Curve<'a> {
    fn get(&self, name: &str) -> Option<&'a Value> {
        self.properties.iter().find(|p| p.name == name).map(|p| &p.value)
    }
    fn keys(&self) -> impl Iterator<Item = &'a StructValue> {
        self.get("Keys").and_then(|v| v.as_array()).unwrap_or(&[]).iter().filter_map(|k| k.as_struct())
    }
}

/// One row for each key of each curve.
fn keys(src: &Source, curves: &[Curve], first: Option<&str>) -> Table {
    let rows = curves.iter().flat_map(|c| {
        let interpolation = interpolation_name(&src.text(c.get("InterpMode")));
        c.keys().map(move |k| {
            let cells = key_cells(src, k, &interpolation);
            (format!("{} {}", c.name, cells[0]), first.iter().map(|_| c.name.clone()).chain(cells).collect())
        })
    });
    let columns: Vec<&str> = first.into_iter().chain(KEY_COLUMNS.iter().copied()).collect();
    table("Keys", &columns, rows)
}

/// What a curve does before its first key and after its last one, and its value without any key.
fn around(src: &Source, curves: &[Curve]) -> Vec<Entry> {
    let mut out = vec![];
    for c in curves {
        let prefix = if c.name.is_empty() { String::new() } else { format!("{}.", c.name) };
        for (field, label) in [("PreInfinityExtrap", "Before the first key"), ("PostInfinityExtrap", "After the last key"), ("DefaultValue", "Value without keys")] {
            let value = src.text(c.get(field));
            let value = value.rsplit("::").next().unwrap_or_default().trim_start_matches("RCCE_");
            // The largest number stands for "not set", and curves are constant there unless somebody changes it.
            let set = c.get(field).and_then(|v| v.as_f64()).is_none_or(|v| v < f32::MAX as f64);
            if set && !matches!(value, "" | "Constant") {
                out.push(Entry { name: format!("{prefix}{label}"), value: value.into() });
            }
        }
    }
    out
}

fn is_curve(name: &str) -> bool {
    name == "FloatCurve" || name == "FloatCurves"
}

/// The curves of one asset: one, or one for each axis or color.
fn curves_of(o: &Object) -> Vec<Curve<'_>> {
    let names: &[&str] = match o.class.as_str() {
        "CurveVector" => &["X", "Y", "Z"],
        "CurveLinearColor" => &["Red", "Green", "Blue", "Alpha"],
        _ => &[""],
    };
    o.properties
        .iter()
        .filter(|p| is_curve(&p.name))
        .filter_map(|p| Some(Curve { name: names.get(p.array_index as usize)?.to_string(), properties: &p.value.as_struct()?.fields }))
        .collect()
}

fn curve(src: &Source, o: &Object) -> Vec<Table> {
    let curves = curves_of(o);
    let mut settings = around(src, &curves);
    settings.extend(src.flat(&o.properties, |n| is_curve(n) || NOISE.contains(&n)));
    vec![keys(src, &curves, (o.class != "CurveFloat").then_some("Curve")), table::settings(settings)]
}

fn table_curves(o: &Object) -> Vec<Curve<'_>> {
    let rows = o.extras.iter().find_map(|e| if let Extra::CurveTable(rows) = e { Some(rows.as_slice()) } else { None }).unwrap_or_default();
    rows.iter().map(|(name, p)| Curve { name: name.clone(), properties: p }).collect()
}

/// What to draw above the tables of a curve or of a table of curves.
pub fn curves(src: &Source, o: &Object) -> Vec<model::Curve> {
    match o.class.as_str() {
        "CurveFloat" | "CurveVector" | "CurveLinearColor" => drawn(src, &curves_of(o), "Keys", ""),
        "CurveTable" | "CompositeCurveTable" => {
            let curves = table_curves(o);
            drawn(src, &curves, if grid(src, &curves).is_some() { "Rows" } else { "Keys" }, "")
        }
        _ => vec![],
    }
}

/// The curves of a track of a timeline.
pub fn track_curves(src: &Source, o: &Object, table: &str, track: &str) -> Vec<model::Curve> {
    drawn(src, &curves_of(o), table, track)
}

fn drawn(src: &Source, curves: &[Curve], table: &str, owner: &str) -> Vec<model::Curve> {
    let one = |c: &Curve| {
        let of_curve = interpolation_name(&src.text(c.get("InterpMode")));
        let all: Vec<&StructValue> = c.keys().collect();
        let number = |k: &StructValue, name: &str| k.get(name).and_then(|v| v.as_f64()).unwrap_or(0.0);
        let keys: Vec<CurveKey> = all.iter().enumerate().map(|(i, k)| {
            let shape = match key_cells(src, k, &of_curve)[2].as_str() {
                "Constant" => Shape::Constant,
                "Linear" => Shape::Linear,
                _ => Shape::Cubic,
            };
            let (time, value) = (number(k, "Time"), number(k, "Value"));
            let bend = all.get(i + 1).filter(|_| shape == Shape::Cubic).map(|next| {
                let (time2, value2) = (number(next, "Time"), number(next, "Value"));
                let (x1, y1) = handle(k, "Leave", 2, time2 - time);
                let (x2, y2) = handle(next, "Arrive", 1, time2 - time);
                [time + x1, value + y1, time2 - x2, value2 - y2].map(|v| v as f32)
            });
            CurveKey { time: time as f32, value: value as f32, shape, bend }
        }).collect();
        let name = [owner, &c.name].into_iter().filter(|n| !n.is_empty()).collect::<Vec<_>>().join(" · ");
        // A damaged file could have anything here, and JSON has no infinity.
        let valid = keys.iter().all(|k| k.time.is_finite() && k.value.is_finite() && k.bend.iter().flatten().all(|v| v.is_finite()));
        (valid && !keys.is_empty()).then(|| model::Curve { table: table.into(), name, keys })
    };
    curves.iter().filter_map(one).collect()
}

/// How far the tangent of a key bends the line: a third of the way, unless the author gave it another length.
fn handle(key: &StructValue, side: &str, bit: i64, length: f64) -> (f64, f64) {
    let number = |name: &str| key.get(&format!("{side}{name}")).and_then(|v| v.as_f64()).unwrap_or(0.0);
    let slope = number("Tangent");
    let weighted = key.get("TangentWeightMode").and_then(|v| v.as_i64()).unwrap_or(0) & bit != 0;
    let x = if weighted { number("TangentWeight") / (1.0 + slope * slope).sqrt() } else { length / 3.0 };
    (x, x * slope)
}

fn curve_table(src: &Source, o: &Object) -> Vec<Table> {
    let curves = table_curves(o);
    let mut settings = around(src, &curves);
    settings.extend(src.flat(&o.properties, |n| NOISE.contains(&n)));
    vec![grid(src, &curves).unwrap_or_else(|| keys(src, &curves, Some("Row"))), table::settings(settings)]
}

/// Like the editor and the CSV files that these tables are made from: a column for each time.
/// Only when a key is no more than a value: the tangents of a cubic curve need rows of their own.
fn grid(src: &Source, curves: &[Curve]) -> Option<Table> {
    let mut times: Vec<f64> = vec![];
    let mut content = vec![];
    for c in curves {
        let of_row = interpolation_name(&src.text(c.get("InterpMode")));
        let mut kinds: Vec<String> = vec![];
        let mut values = vec![];
        for k in c.keys() {
            let time = k.get("Time")?.as_f64()?;
            let [_, value, kind, ..] = key_cells(src, k, &of_row);
            if !kinds.contains(&kind) {
                kinds.push(kind);
            }
            if !times.contains(&time) {
                times.push(time);
            }
            values.push((time, value));
        }
        if kinds.len() > 1 || kinds.iter().any(|k| k.starts_with("Cubic")) {
            return None;
        }
        content.push((c.name.clone(), kinds.pop().unwrap_or(of_row), values));
    }
    times.sort_by(f64::total_cmp);
    let columns: Vec<String> = ["Row".into(), "Interpolation".into()].into_iter().chain(times.iter().map(|t| t.to_string())).collect();
    let rows = content.into_iter().map(|(name, kind, values)| {
        let cells = times.iter().map(|t| values.iter().find(|(time, _)| time == t).map(|(_, v)| v.clone()).unwrap_or_default());
        (name.clone(), [name, kind].into_iter().chain(cells).collect())
    });
    Some(Table { title: "Rows".into(), columns, rows: table::unique(rows) })
}

#[cfg(test)]
mod tests {
    use super::*;
    use rust_uasset::object::StringTableEntry;

    /// No public file with tangents of another length was found.
    #[test]
    fn tangents() {
        let property = |name: &str, value: Value| Property { name: name.into(), array_index: 0, ty: None, value };
        let key = |mode: u64| StructValue {
            type_name: "RichCurveKey".into(),
            fields: vec![property("TangentWeightMode", Value::UInt(mode)), property("LeaveTangent", Value::Float(0.75)), property("LeaveTangentWeight", Value::Float(5.0))],
            native: true,
        };
        assert_eq!(handle(&key(0), "Leave", 2, 6.0), (2.0, 1.5));
        assert_eq!(handle(&key(1), "Leave", 2, 6.0), (2.0, 1.5));
        assert_eq!(handle(&key(2), "Leave", 2, 6.0), (4.0, 3.0));
    }

    /// No public file with notes was found.
    #[test]
    fn notes_of_a_string_table() {
        let entry = |key: &str, dev_notes: &str| StringTableEntry { key: key.into(), source: "Play".into(), dev_notes: dev_notes.into() };
        let t = StringTable {
            namespace: String::new(),
            entries: vec![entry("A", "Main menu"), entry("B", "")],
            metadata: vec![("A".into(), vec![("Comment".into(), "Short".into())])],
        };
        let all = string_table(&t);
        assert_eq!(all[0].rows[0].cells, ["A", "Play", "Main menu\nComment = Short"]);
        assert_eq!(all[0].rows[1].cells, ["B", "Play", ""]);
        assert!(all[1].rows.is_empty());
    }
}
