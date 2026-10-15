/**
 * Room geometry, computed by the server (response contract v1 §4).
 *
 * The model is handed these numbers as facts rather than asked to multiply the
 * dimensions itself: language models are unreliable at arithmetic, and a wrong
 * floor area would silently skew every quantity in every tier. Values are given
 * in the user's own unit (what the quantities are displayed in) and in imperial
 * (what US retail prices are quoted per).
 */

import { EstimateError, USER_MESSAGES } from './errors.js';
import { isFiniteNumber, round2 } from './numbers.js';

const SQFT_PER_SQM = 10.7639;
const FT_PER_M = 3.28084;

const UNIT_LABELS = {
  ft: { lengthUnit: 'ft', areaUnit: 'sq ft' },
  m: { lengthUnit: 'm', areaUnit: 'm²' },
};

/**
 * Floor area L×W, perimeter 2×(L+W) and, when a height is given, gross wall
 * area 2×(L+W)×H. Openings (doors, windows) are not deducted here; the prompt
 * leaves that judgement to the model, which can see the brief and photos.
 *
 * Throws EstimateError on dimensions the guards should already have refused,
 * so a malformed row fails closed instead of producing a $0 estimate.
 */
export function computeGeometry({ length, width, height, unit }) {
  const labels = UNIT_LABELS[unit];
  if (!labels) throw invalid('unknown unit "' + unit + '"');
  if (!isPositive(length) || !isPositive(width)) throw invalid('length and width must be positive numbers');

  const hasHeight = height !== null && height !== undefined;
  if (hasHeight && !isPositive(height)) throw invalid('height must be a positive number when present');

  const floorArea = length * width;
  const perimeter = 2 * (length + width);
  const wallArea = hasHeight ? perimeter * height : null;

  const areaToSqFt = unit === 'm' ? SQFT_PER_SQM : 1;
  const lengthToFt = unit === 'm' ? FT_PER_M : 1;

  return {
    unit,
    lengthUnit: labels.lengthUnit,
    areaUnit: labels.areaUnit,
    length,
    width,
    height: hasHeight ? height : null,
    floorArea: round2(floorArea),
    wallArea: wallArea === null ? null : round2(wallArea),
    perimeter: round2(perimeter),
    imperial: {
      floorAreaSqFt: round2(floorArea * areaToSqFt),
      wallAreaSqFt: wallArea === null ? null : round2(wallArea * areaToSqFt),
      perimeterFt: round2(perimeter * lengthToFt),
    },
  };
}

function isPositive(value) {
  return isFiniteNumber(value) && value > 0;
}

function invalid(detail) {
  return new EstimateError('invalid geometry: ' + detail, USER_MESSAGES.badInput);
}
