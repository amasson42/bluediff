//! The engine-independent model given to the diff and the viewer, as JSON.

use serde::Serialize;

/// Raise when a field changes meaning or disappears.
pub const MODEL_VERSION: u32 = 2;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Model {
    pub version: u32,
    /// Engine that saved the file, such as "5.4.2". Empty when the file does not say.
    pub engine: String,
    /// True when the file is newer than the versions the parser knows.
    pub newer_than_supported: bool,
    pub package: String,
    pub name: String,
    /// Asset class: "Blueprint", "WidgetBlueprint", "Material", "DataTable", "UserDefinedStruct"...
    pub class: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub blueprint: Option<Blueprint>,
    pub graphs: Vec<Graph>,
    /// The tree of a UI widget. Each one comes after its parent, in the order of the file.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub widgets: Vec<Widget>,
    /// What the items of `widgets` are, when they are not the widgets of a UI widget: "States".
    #[serde(skip_serializing_if = "str::is_empty")]
    pub tree_title: &'static str,
    /// Everything that is best read as rows, besides what `blueprint` holds.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub tables: Vec<Table>,
    /// The curves of these tables, to draw above them.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub curves: Vec<Curve>,
    /// Packages of the enumerations made in the editor that this file uses. Only their own files have the names that
    /// people gave to "NewEnumerator1".
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub enums: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub image: Option<Image>,
    /// What people should know about this view, such as what it leaves out.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub notes: Vec<String>,
    /// Parts that could not be read, or that disagree with each other.
    pub warnings: Vec<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Blueprint {
    pub parent: String,
    pub interfaces: Vec<String>,
    pub variables: Vec<Variable>,
    pub components: Vec<Component>,
    pub defaults: Vec<Entry>,
}

/// A picture that is in the file as it is. The page reads it from there.
#[derive(Debug, Serialize)]
pub struct Image {
    pub title: String,
    /// The same in two versions when the picture did not change.
    pub id: String,
    /// "image/png", "image/jpeg", or the raw pixels "bgra8" and "g8".
    pub kind: String,
    pub offset: usize,
    pub size: usize,
    pub width: u32,
    pub height: u32,
}

#[derive(Debug, Clone, Serialize)]
pub struct Entry {
    pub name: String,
    pub value: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Variable {
    pub id: String,
    pub name: String,
    pub r#type: String,
    pub default: String,
    pub settings: Vec<Entry>,
}

#[derive(Debug, Serialize)]
pub struct Component {
    pub id: String,
    pub name: String,
    pub class: String,
    /// Name of the component it is attached to. Empty for a root.
    pub parent: String,
    pub properties: Vec<Entry>,
}

#[derive(Debug, Serialize)]
pub struct Widget {
    /// Stays the same when the widget gets another name. Older engines do not store it: then it is the name.
    pub id: String,
    pub name: String,
    pub class: String,
    /// ID of the widget that contains it. Empty for the root.
    pub parent: String,
    /// What holds it in its parent, such as "CanvasPanelSlot", or the name of a named slot.
    pub place: String,
    /// Settings of the place: position, alignment, padding.
    pub slot: Vec<Entry>,
    pub properties: Vec<Entry>,
}

#[derive(Debug, Serialize)]
pub struct Table {
    pub title: String,
    pub columns: Vec<String>,
    pub rows: Vec<Row>,
}

#[derive(Debug, Serialize)]
pub struct Row {
    /// Unique in the table, the same in two versions of the file.
    pub id: String,
    /// One for each column. A cell with a structure has one line for each value.
    pub cells: Vec<String>,
}

#[derive(Debug, Serialize)]
pub struct Curve {
    /// Title of the table that has its keys.
    pub table: String,
    /// Unique in the table. Empty for the only curve of an asset.
    pub name: String,
    pub keys: Vec<CurveKey>,
}

#[derive(Debug, Serialize)]
pub struct CurveKey {
    pub time: f32,
    pub value: f32,
    /// The line from this key to the next one.
    pub shape: Shape,
    /// For a cubic line, the two points that bend it: from this key, and from the next one. Each is a time and a value.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bend: Option<[f32; 4]>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Shape {
    /// Keeps its value until the next key.
    Constant,
    Linear,
    Cubic,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum GraphKind {
    Event,
    Function,
    Macro,
    Interface,
    Delegate,
    Collapsed,
    Animation,
    StateMachine,
    /// Inside a state of a state machine.
    State,
    /// The rule of a transition between two states.
    Transition,
    Material,
    /// Each node is under the one that runs it.
    BehaviorTree,
    Other,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Graph {
    pub id: String,
    pub name: String,
    pub kind: GraphKind,
    /// For a nested graph: ID of the node that contains it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub owner: Option<String>,
    pub nodes: Vec<Node>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Node {
    /// `NodeGuid`: stays the same between two versions of the file.
    pub id: String,
    /// Object name, unique in its graph.
    pub name: String,
    pub class: String,
    pub class_path: String,
    pub title: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub subtitle: String,
    pub x: i64,
    pub y: i64,
    /// Only stored for resizable nodes, such as comment boxes.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub width: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub height: Option<i64>,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub comment: String,
    /// "Disabled" or "DevelopmentOnly". Empty when the node is enabled.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub enabled_state: String,
    pub pins: Vec<Pin>,
    /// Every other stored setting: what it calls, what it refers to, its options.
    pub properties: Vec<Entry>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Pin {
    pub id: String,
    pub name: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub label: String,
    pub output: bool,
    pub r#type: PinType,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub default: String,
    #[serde(skip_serializing_if = "is_false")]
    pub hidden: bool,
    #[serde(skip_serializing_if = "is_false")]
    pub advanced: bool,
    #[serde(skip_serializing_if = "is_false")]
    pub orphaned: bool,
    /// Pin this one was split from.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub parent: Option<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub links: Vec<Link>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PinType {
    pub category: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub sub_category: String,
    /// Class, struct or enum of the pin.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub object: String,
    /// "array", "set" or "map". Empty for a single value.
    #[serde(skip_serializing_if = "str::is_empty")]
    pub container: &'static str,
    /// Readable form, such as "Array<object<Actor>>".
    pub display: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Link {
    /// Object name of the other node.
    pub node: String,
    pub pin: String,
}

fn is_false(b: &bool) -> bool {
    !b
}
