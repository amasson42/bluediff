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
  /** Everything that is best read as rows, besides what `blueprint` holds. */
  tables?: Table[];
  warnings: string[];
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

export interface Row {
  /** Unique in the table, the same in two versions of the file. */
  id: string;
  /** One for each column. A cell with a structure has one line for each value. */
  cells: string[];
}

export type GraphKind =
  | 'event' | 'function' | 'macro' | 'interface' | 'delegate' | 'collapsed'
  | 'animation' | 'stateMachine' | 'state' | 'transition' | 'material' | 'other';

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
