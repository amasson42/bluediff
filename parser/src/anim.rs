//! Animations: what plays when. Montages and composites with their sections, segments and notifies, blend spaces with
//! their samples.

use rust_uasset::object::Object;
use rust_uasset::property::{StructValue, Value};

use crate::convert::Source;
use crate::model::Table;
use crate::{names, table};

const CLASSES: &[&str] = &["AnimMontage", "AnimComposite", "BlendSpace", "BlendSpace1D", "AimOffsetBlendSpace", "AimOffsetBlendSpace1D"];

/// What the editor computes from the animations, and what has a table of its own.
const NOISE: &[&str] = &[
    "CompositeSections", "SlotAnimTracks", "AnimationTrack", "Notifies", "AnimNotifyTracks", "BranchingPointMarkers", "BranchingPointStateNotifyIndices", "DataModel", "DataModelInterface",
    "SampleData", "GridSamples", "BlendSpaceData", "BlendParameters", "BlendParameters[1]", "BlendParameters[2]", "SampleIndexWithMarkers", "DimensionIndices", "AnimLength", "RawCurveData", "ThumbnailInfo",
];
/// Where a notify is. The time says it.
const NOTIFY_NOISE: &[&str] = &[
    "NotifyName", "Notify", "NotifyStateClass", "Duration", "EndLink", "Guid", "TrackIndex", "TriggerTimeOffset", "EndTriggerTimeOffset", "LinkedMontage", "SlotIndex", "SegmentIndex", "LinkMethod",
    "CachedLinkMethod", "SegmentBeginTime", "SegmentLength", "LinkValue", "LinkedSequence", "DisplayTime", "bConvertedFromBranchingPoint", "NotifyColor",
];

/// Settings of a notify that nobody changed.
const NOTIFY_DEFAULTS: &[(&str, &str)] = &[
    ("TriggerWeightThreshold", "0.00001"), ("MontageTickType", "EMontageNotifyTickType::Queued"), ("NotifyTriggerChance", "1.0"), ("NotifyFilterType", "ENotifyFilterType::NoFiltering"),
    ("NotifyFilterLOD", "0"), ("bTriggerOnDedicatedServer", "true"), ("bTriggerOnFollower", "false"), ("bCanBeFilteredViaRequest", "true"),
];

pub fn is_anim(o: &Object) -> bool {
    CLASSES.contains(&o.class.as_str())
}

fn list<'v>(v: Option<&'v Value>) -> Vec<&'v StructValue> {
    v.and_then(|v| v.as_array()).unwrap_or(&[]).iter().filter_map(|v| v.as_struct()).collect()
}

fn number(v: Option<&Value>) -> f64 {
    match v {
        Some(Value::Float(f)) => *f as f64,
        Some(Value::Double(f)) => *f,
        Some(Value::Int(i)) => *i as f64,
        _ => 0.0,
    }
}

/// Seconds, without the noise of small numbers.
fn seconds(t: f64) -> String {
    let text = format!("{t:.4}");
    let text = text.trim_end_matches('0').trim_end_matches('.');
    if text == "-0" { "0".into() } else { text.into() }
}

/// The time of a section or of a notify: it is counted from its segment, or from the start.
fn time(src: &Source, s: &StructValue) -> f64 {
    let (value, begin) = (number(s.get("LinkValue")), number(s.get("SegmentBeginTime")));
    match src.text(s.get("LinkMethod")).rsplit("::").next() {
        Some("Relative") => begin + value,
        Some("Proportional") => begin + value * number(s.get("SegmentLength")),
        _ => value,
    }
}

fn table(title: &str, columns: &[&str], rows: Vec<(String, Vec<String>)>) -> Table {
    Table { title: title.into(), columns: columns.iter().map(|c| c.to_string()).collect(), rows: table::unique(rows.into_iter()) }
}

pub fn tables(src: &Source, o: &Object) -> Vec<Table> {
    let mut all = vec![table::settings(src.flat_with_inner(o, |n| NOISE.contains(&n)))];
    all.extend(parts(src, o));
    all.retain(|t| !t.rows.is_empty());
    all
}

/// Everything but the settings.
pub fn parts(src: &Source, o: &Object) -> Vec<Table> {
    let text = |s: &StructValue, name: &str| src.text(s.get(name));
    let sections = list(o.prop("CompositeSections")).into_iter().map(|s| {
        let name = text(s, "SectionName");
        (name.clone(), vec![name, seconds(time(src, s)), text(s, "NextSectionName")])
    });

    let mut segments = vec![];
    let slots = list(o.prop("SlotAnimTracks")).into_iter().map(|s| (text(s, "SlotName"), s.get("AnimTrack"))).chain([(String::new(), o.prop("AnimationTrack"))]);
    for (slot, track) in slots {
        for s in list(track.and_then(|t| t.as_struct()).and_then(|t| t.get("AnimSegments"))) {
            let animation = text(s, "AnimReference");
            let values = ["StartPos", "AnimStartTime", "AnimEndTime", "AnimPlayRate"].map(|n| seconds(number(s.get(n))));
            segments.push((format!("{slot}\n{animation}"), [vec![slot.clone(), animation], values.to_vec(), vec![text(s, "LoopingCount")]].concat()));
        }
    }

    let tracks: Vec<String> = list(o.prop("AnimNotifyTracks")).into_iter().map(|t| text(t, "TrackName")).collect();
    let notifies = list(o.prop("Notifies")).into_iter().map(|n| {
        let object = [n.get("Notify"), n.get("NotifyStateClass")].into_iter().flatten().find_map(|v| src.object(v.as_object()?));
        let name = names::class(&text(n, "NotifyName")).to_string();
        let class = object.map(|o| names::readable(names::class(&o.class).trim_start_matches("AnimNotifyState_").trim_start_matches("AnimNotify_"))).unwrap_or_default();
        let mut settings: Vec<String> = object.map(|o| src.flat_with_inner(o, |_| false)).unwrap_or_default().into_iter().map(|e| format!("{}: {}", e.name, e.value)).collect();
        for f in n.fields.iter().filter(|f| !NOTIFY_NOISE.contains(&f.name.as_str())) {
            let value = src.value(&f.value);
            if !NOTIFY_DEFAULTS.contains(&(f.name.as_str(), value.as_str())) {
                settings.push(format!("{}: {value}", f.name));
            }
        }
        let track = number(n.get("TrackIndex")) as usize;
        let id = Some(text(n, "Guid")).filter(|g| g.bytes().any(|b| b.is_ascii_hexdigit() && b != b'0')).unwrap_or_else(|| format!("{name}\n{class}"));
        (id, vec![name, class, seconds(time(src, n)), seconds(number(n.get("Duration"))), tracks.get(track).cloned().unwrap_or_else(|| track.to_string()), settings.join("\n")])
    });

    let axes = (0..3).filter_map(|i| {
        let name = if i == 0 { "BlendParameters".into() } else { format!("BlendParameters[{i}]") };
        let axis = o.properties.iter().find(|p| p.display_name() == name)?.value.as_struct()?;
        // An axis that is not used.
        if text(axis, "DisplayName").is_empty() {
            return None;
        }
        // The file leaves out what is still as in a new blend space.
        let fields = [("DisplayName", ""), ("Min", "0.0"), ("Max", "100.0"), ("GridNum", "4"), ("bSnapToGrid", "false"), ("bWrapInput", "false")].map(|(n, normal)| {
            let value = text(axis, n);
            if value.is_empty() { normal.into() } else { value }
        });
        Some((["X", "Y", "Z"][i].to_string(), [vec![["X", "Y", "Z"][i].to_string()], fields.to_vec()].concat()))
    });
    let samples = list(o.prop("SampleData")).into_iter().map(|s| {
        let animation = text(s, "Animation");
        let place = s.get("SampleValue").and_then(|v| v.as_struct());
        let at = ["X", "Y"].map(|n| seconds(number(place.and_then(|p| p.get(n)))));
        (animation.clone(), [vec![animation], at.to_vec(), vec![text(s, "RateScale")]].concat())
    });

    let mut all = vec![
        table("Sections", &["Section", "Start", "Next"], sections.collect()),
        table("Segments", &["Slot", "Animation", "Start", "From", "To", "Speed", "Loops"], segments),
        table("Notifies", &["Name", "Class", "Time", "Duration", "Track", "Settings"], notifies.collect()),
        table("Axes", &["Axis", "Name", "Min", "Max", "Grid", "Snap", "Wrap"], axes.collect()),
        table("Samples", &["Animation", "X", "Y", "Speed"], samples.collect()),
    ];
    all.retain(|t| !t.rows.is_empty());
    all
}
