import { expect, test } from '@playwright/test';
import { colorOf } from '../../src/viewer/layout';

test('reads both kinds of colours', () => {
  const linear = '/Script/CoreUObject.LinearColor';
  expect(colorOf('(R=1.000000,G=0.000000,B=0.756586,A=1.000000)', linear)).toEqual({ color: 'color(srgb-linear 1 0 0.756586)', text: '' });
  expect(colorOf('(R=0.0,G=2.5,B=0.0,A=0.5)', linear)).toEqual({ color: 'color(srgb-linear 0 2.5 0)', text: 'A 0.5' });
  expect(colorOf('(B=255,G=128,R=0,A=255)', '/Script/CoreUObject.Color')).toEqual({ color: 'rgb(0 128 255)', text: '' });
  // Not a colour, or not one that can be read: it is shown as text.
  expect(colorOf('(X=1.000000,Y=1.000000)', '/Script/CoreUObject.Vector2D')).toBeUndefined();
  for (const value of ['', '()', 'red', '(R=1.0.0,G=0,B=0)', '(R=url(x),G=0,B=0)']) expect(colorOf(value, linear), value).toEqual(value.includes('url') ? { color: 'color(srgb-linear 0 0 0)', text: '' } : undefined);
});
