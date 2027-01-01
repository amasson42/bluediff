// The model written by the parser. Keep it the same as parser/src/model.rs.
// Fields marked optional are left out of the JSON when they are empty or false.

export interface Model {
  version: number;
  /** Engine that saved the file, such as "5.4.2". Empty when the file does not say. */
  engine: string;
  newerThanSupported: boolean;
  package: string;
  name: string;
  /** Asset class: "Blueprint", "WidgetBlueprint", "Material", "DataTable", "UserDefinedStruct"... */
  class: string;
  blueprint?: Blueprint;
  graphs: Graph[];
  /** The tree of a UI widget. Each one comes after its parent, in the order of the file. */
  widgets?: Widget[];
  /** What the items of `widgets` are, when they are not the widgets of a UI widget: "States". */
  treeTitle?: string;
  /** Everything that is best read as rows, besides what `blueprint` holds. */
  tables?: Table[];
  /** The curves of these tables, to draw above them. */
  curves?: Curve[];
  /** Packages of the enumerations made in the editor that this file uses. Only their own files have the names that people gave to "NewEnumerator1". */
  enums?: string[];
  image?: Image;
  /** What people should know about this view, such as what it leaves out. */
  notes?: string[];
  warnings: string[];
}

/** A picture that is in the file as it is. */
export interface Image {
  /** "Image" for what the artist imported, "Preview" for the small one of the editor. */
  title: string;
  /** The same in two versions when the picture did not change. */
  id: string;
  /** "image/png", "image/jpeg", or the raw pixels "bgra8" and "g8". */
  kind: string;
  offset: number;
  size: number;
  width: number;
  height: number;
  /** That part of the file. Not from the parser: added after reading. */
  file?: Blob;
}

export interface Blueprint {
  parent: string;
  interfaces: string[];
  variables: Variable[];
  components: Component[];
  defaults: Entry[];
}

export interface Entry {
  name: string;
  value: string;
}

export interface Variable {
  id: string;
  name: string;
  type: string;
  default: string;
  settings: Entry[];
}

export interface Component {
  id: string;
  name: string;
  class: string;
  /** Name of the component it is attached to. Empty for a root. */
  parent: string;
  properties: Entry[];
}

export interface Widget {
  /** Stays the same when the widget gets another name. Older engines do not store it: then it is the name. */
  id: string;
  name: string;
  class: string;
  /** ID of the widget that contains it. Empty for the root. */
  parent: string;
  /** What holds it in its parent, such as "CanvasPanelSlot", or the name of a named slot. */
  place: string;
  /** Settings of the place: position, alignment, padding. */
  slot: Entry[];
  properties: Entry[];
}

export interface Table {
  title: string;
  columns: string[];
  rows: Row[];
}

export interface Curve {
  /** Title of the table that has its keys. */
  table: string;
  /** Unique in the table. Empty for the only curve of an asset. */
  name: string;
  keys: CurveKey[];
}

export interface CurveKey {
  time: number;
  value: number;
  /** The line from this key to the next one. A constant one keeps its value until there. */
  shape: 'constant' | 'linear' | 'cubic';
  /** For a cubic line, the two points that bend it: from this key, and from the next one. Each is a time and a value. */
  bend?: [number, number, number, number];
}

export interface Row {
  /** Unique in the table, the same in two versions of the file. */
  id: string;
  /** One for each column. A cell with a structure has one line for each value. */
  cells: string[];
}

export type GraphKind =
  | 'event' | 'function' | 'macro' | 'interface' | 'delegate' | 'collapsed'
  | 'animation' | 'stateMachine' | 'state' | 'transition' | 'material' | 'behaviorTree' | 'other';

export interface Graph {
  id: string;
  name: string;
  kind: GraphKind;
  /** For a nested graph: ID of the node that contains it. */
  owner?: string;
  nodes: Node[];
}

export interface Node {
  /** Stays the same between two versions of the file. */
  id: string;
  /** Unique in its graph. Links use it. */
  name: string;
  class: string;
  classPath: string;
  title: string;
  subtitle?: string;
  x: number;
  y: number;
  width?: number;
  height?: number;
  comment?: string;
  enabledState?: string;
  pins: Pin[];
  properties: Entry[];
}

export interface Pin {
  id: string;
  name: string;
  label?: string;
  output: boolean;
  type: PinType;
  default?: string;
  hidden?: boolean;
  advanced?: boolean;
  orphaned?: boolean;
  parent?: string;
  links?: Link[];
}

export interface PinType {
  category: string;
  subCategory?: string;
  object?: string;
  container?: string;
  display: string;
}

export interface Link {
  /** `name` of the other node. */
  node: string;
  /** `id` of the other pin. */
  pin: string;
}
