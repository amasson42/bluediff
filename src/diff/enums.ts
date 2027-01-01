// The value of an enumeration made in the editor is stored as "E_Color::NewEnumerator1". The name that people gave to it
// is only in the file of the enumeration.

import type { Model } from '../model';

/** For the package of an enumeration, "/Game/Data/E_Color": its internal names, and what people call them. */
export type EnumNames = Map<string, Map<string, string>>;

const VALUE = /([^\s:.,;()[\]{}="']+)::(NewEnumerator\d+)/g;

/** The packages of the enumerations whose values these versions have. */
export const enumsOf = (models: Model[]) => [...new Set(models.filter((m) => m.enums && JSON.stringify(m).includes('NewEnumerator')).flatMap((m) => m.enums!))];

/** What an enumeration says about its values. */
export function namesIn(model: Model): Map<string, string> | undefined {
  const values = model.class === 'UserDefinedEnum' ? model.tables?.find((t) => t.title === 'Values') : undefined;
  return values && new Map(values.rows.map((r) => [r.id, r.cells[0]!]));
}

/**
 * Writes the names in the models themselves. All versions of a file must get the same names: a value that has
 * another name now is a change of the enumeration, and not of every file that uses it.
 */
export function nameValues(models: Model[], names: EnumNames) {
  const byName = new Map<string, Map<string, string> | undefined>();
  for (const [path, values] of names) {
    const name = path.split('/').at(-1)!;
    // Two folders can have an enumeration with the same name: then nobody knows which one it is.
    byName.set(name, byName.has(name) ? undefined : values);
  }
  const text = (value: string) => value.replace(VALUE, (all, name: string, internal: string) => {
    const shown = byName.get(name)?.get(internal);
    return shown === undefined ? all : `${name}::${shown}`;
  });
  const walk = (value: unknown): unknown => {
    if (typeof value === 'string') return value.includes('::NewEnumerator') ? text(value) : value;
    if (Array.isArray(value)) value.forEach((x, i) => (value[i] = walk(x)));
    else if (isPlain(value)) {
      for (const [key, x] of Object.entries(value)) value[key] = walk(x);
      // A pin only has the last part, and says where its enumeration is.
      const { default: internal, type } = value as { default?: string; type?: { object?: string } };
      const shown = internal?.startsWith?.('NewEnumerator') && names.get(type?.object?.split('.')[0] ?? '')?.get(internal);
      if (shown) value.default = shown;
    }
    return value;
  };
  for (const model of models) walk(model);
}

/** Not a file: a model can have the one of its picture. */
const isPlain = (value: unknown): value is Record<string, unknown> => !!value && Object.getPrototypeOf(value) === Object.prototype;
