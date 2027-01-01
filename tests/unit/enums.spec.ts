import { expect, test } from '@playwright/test';
import { enumsOf, namesIn, nameValues } from '../../src/diff/enums';
import { load } from './models';

const names = (file: string) => namesIn(load(file))!;
const attack = '/Game/Blueprint/Property/Attack/E_AttackType';
const state = '/Game/Blueprint/Attribute/Child/Combat/DataType/E_CombatState';

test('writes the names of values in pins, variables and settings', () => {
  const model = load('5.4_AC_Combat');
  expect(enumsOf([model])).toEqual(expect.arrayContaining([attack, state]));
  nameValues([model], new Map([[attack, new Map([['NewEnumerator0', 'Heavy']])], [state, new Map([['NewEnumerator2', 'Blocking']])]]));
  expect(model.blueprint!.variables.map((v) => v.default)).toContain('E_CombatState::Blocking');
  const pins = model.graphs.flatMap((g) => g.nodes).flatMap((n) => n.pins);
  expect(pins.filter((p) => p.default === 'Heavy').every((p) => p.type.object!.startsWith(attack))).toBe(true);
  expect(pins.some((p) => p.default === 'Heavy')).toBe(true);
  // A value without a name here keeps its own.
  expect(pins.some((p) => p.default === 'NewEnumerator1' && p.type.object!.startsWith(state))).toBe(true);
});

test('two enumerations with the same name: nobody knows which one a setting uses', () => {
  const model = load('5.4_DA_Sword');
  const before = JSON.stringify(model);
  nameValues([model], new Map([['/Game/A/E_InventoryItemType', names('5.4_E_DamageType')], ['/Game/B/E_InventoryItemType', names('5.4_E_DamageType_v1')]]));
  expect(JSON.stringify(model)).toBe(before);
});

test('only an enumeration has names, and a file without one asks for nothing', () => {
  expect(names('5.4_E_DamageType').get('NewEnumerator0')).toBe('Physical');
  expect(namesIn(load('5.4_DA_Sword'))).toBeUndefined();
  expect(enumsOf([load('5.2_BP_Enemy'), load('5.4_E_DamageType')])).toEqual([]);
});
