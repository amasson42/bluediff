// The model written by the parser. Keep it the same as parser/src/model.rs.
// Fields marked optional are left out of the JSON when they are empty or false.

export interface Model {
  version: number;
  /** Engine that saved the file, such as "5.4.2". Empty when the file does not say. */
  engine: string;
  newerThanSupported: boolean;
  package: string;
  blueprint: Blueprint;
  graphs: Graph[];
  warnings: string[];
}

export interface Blueprint {
  name: string;
  class: string;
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

export type GraphKind = 'event' | 'function' | 'macro' | 'interface' | 'delegate' | 'collapsed' | 'other';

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
