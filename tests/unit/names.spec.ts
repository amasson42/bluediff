import { expect, test } from '@playwright/test';
import { readable } from '../../src/diff/names';

test('names are written like in the editor', () => {
  // The same list as in parser/src/names.rs.
  for (const [raw, shown] of [
    ['K2_SetActorLocation', 'Set Actor Location'], ['PrintString', 'Print String'], ['bIsOpen', 'Is Open'], ['GetHUDWidget', 'Get HUD Widget'],
    ['max_HP', 'Max HP'], ['Open the door', 'Open the Door'], ['bullet', 'Bullet'], ['SetWorldScale3D', 'Set World Scale 3D'],
    ['bPrintToLog', 'Print to Log'], ['On_Hit', 'On Hit'], ['PlaySound2D', 'Play Sound 2D'], ['_', '_'], ['', ''], ['Größe', 'Größe'],
  ]) expect(readable(raw!), raw).toBe(shown);
});
