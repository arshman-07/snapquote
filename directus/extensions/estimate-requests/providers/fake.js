/**
 * The `fake` provider: deterministic canned packages, no network, no quota.
 *
 * It exists so the probe accounts (ESTIMATE_FAKE_USERS) and the unit tests
 * can drive the whole pipeline, from claim and tier writes to validation,
 * arithmetic and the final status, without spending Gemini or Tavily credits.
 * Quantities are built from the server's geometry so they scale with the
 * room, but the products and prices are made up.
 *
 * It must never be routed to for real users: its numbers are not estimates.
 * selectProvider() (providers/index.js) picks it only for user ids listed in
 * ESTIMATE_FAKE_USERS, and refuses ESTIMATE_PROVIDER=fake outright.
 */

import { today } from '../result.js';

export const FAKE_MODEL = 'fake';

// Illustrative USD prices per imperial unit (sq ft, linear ft, gallon).
const TIER_PRICES = {
  budget: { title: 'Budget', tagline: 'Gets the job done for less', surface: 2.5, prep: 0.4, paint: 22, trim: 1.2 },
  standard: { title: 'Standard', tagline: 'Solid quality at a mid-range price', surface: 5, prep: 0.8, paint: 38, trim: 2.4 },
  premium: { title: 'Premium', tagline: 'High-end finishes built to last', surface: 9, prep: 1.8, paint: 58, trim: 3.6 },
};

const WASTE_FACTOR = 1.1;
const SQFT_PER_GALLON = 350;
const PAINT_COATS = 2;
const DAY_RATE = 450;
const SQFT_PER_DAY = 100;

export function createFakeProvider() {
  return {
    name: 'fake',
    model: FAKE_MODEL,
    async estimateTier({ tier, geometry, photos, wantLabour }) {
      return {
        package: buildPackageDraft(tier, geometry),
        labour: wantLabour ? buildLabour(geometry) : null,
        photoNotes: photos.length > 0 ? 'Fake provider: ' + photos.length + ' photo(s) received, not analysed.' : null,
        usage: { tokensIn: 0, tokensOut: 0, searches: 0 },
      };
    },
  };
}

function buildPackageDraft(tier, geometry) {
  const prices = TIER_PRICES[tier];
  const metric = geometry.unit === 'm';
  // Prices are per imperial unit; quantities are in the user's unit, so a
  // metric job's unit prices are converted to per m² / per m.
  const perArea = (price) => (metric ? price * (geometry.imperial.floorAreaSqFt / geometry.floorArea) : price);
  const perLength = (price) => (metric ? price * (geometry.imperial.perimeterFt / geometry.perimeter) : price);

  const floorWithWaste = Math.ceil(geometry.floorArea * WASTE_FACTOR);
  const trimLength = Math.ceil(geometry.perimeter * WASTE_FACTOR);

  const items = [
    item('Floor surface (' + tier + ')', floorWithWaste, geometry.areaUnit, perArea(prices.surface)),
    item('Underlayment (' + tier + ')', Math.ceil(geometry.floorArea), geometry.areaUnit, perArea(prices.prep)),
    item('Baseboard trim (' + tier + ')', trimLength, geometry.lengthUnit, perLength(prices.trim)),
  ];

  // Paint only when there's a wall area to paint, i.e. a height was given.
  if (geometry.imperial.wallAreaSqFt !== null) {
    const gallons = Math.max(1, Math.ceil((geometry.imperial.wallAreaSqFt * PAINT_COATS) / SQFT_PER_GALLON));
    items.push(item('Interior wall paint (' + tier + ')', gallons, 'gal', prices.paint));
  }

  return {
    title: prices.title,
    tagline: prices.tagline,
    assumptions: ['Fake provider: illustrative prices, not an estimate', '10% waste included'],
    items,
  };
}

function item(name, quantityValue, quantityUnit, unitPrice) {
  return {
    name,
    explanation: 'Placeholder line from the fake provider.',
    quantity: quantityValue + ' ' + quantityUnit,
    quantityValue,
    quantityUnit,
    unitPrice,
    retailer: null,
    url: null,
    priceSource: 'ai_estimate',
    priceCheckedAt: today(),
  };
}

function buildLabour(geometry) {
  const daysMin = Math.max(1, Math.ceil(geometry.imperial.floorAreaSqFt / SQFT_PER_DAY));
  const daysMax = daysMin + 1;
  return {
    daysMin,
    daysMax,
    totalMin: daysMin * DAY_RATE,
    totalMax: daysMax * DAY_RATE,
    basis: 'Fake provider: 1 tradesperson at $' + DAY_RATE + '/day',
  };
}
