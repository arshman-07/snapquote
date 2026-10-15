/**
 * Number helpers shared by the geometry and the server-side dollar maths.
 */

// Round to cents (or to 2 dp for areas). Number.EPSILON nudges values like
// 1.005, which binary floating point stores as 1.00499…, up to the 1.01 a
// person would expect.
export function round2(value) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}
