#!/usr/bin/env node
// WCAG contrast check for the design tokens. Runs as part of `npm run lint`.
//
// Reads three exports straight out of src/constants/theme.ts (parsed with the
// TypeScript compiler, so there's no second copy of the palette to drift):
//   Colors           — { light: {...}, dark: {...} }
//   ContrastPairs    — every fg/bg combination the UI uses, with its minimum
//   DecorativeTokens — tokens exempt from checking (dividers, scrim, aliases)
//
// Fails (exit 1) when any pair is below its minimum in either scheme, or when a
// colour token is neither checked by some pair nor declared decorative — so a
// new token can't slip in unchecked.

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const themePath = join(root, 'src', 'constants', 'theme.ts');
const source = ts.createSourceFile(
  themePath,
  readFileSync(themePath, 'utf8'),
  ts.ScriptTarget.Latest,
  true,
);

// Evaluate a top-level `export const NAME = <literal> as const`. The literals
// are plain object/array/string data, so evaluating their source is safe.
function readConst(name) {
  for (const statement of source.statements) {
    if (!ts.isVariableStatement(statement)) continue;
    for (const decl of statement.declarationList.declarations) {
      if (decl.name.getText(source) !== name || !decl.initializer) continue;
      let init = decl.initializer;
      while (ts.isAsExpression(init) || ts.isSatisfiesExpression(init)) init = init.expression;
      return new Function(`return (${init.getText(source)});`)();
    }
  }
  throw new Error(`theme.ts has no exported const "${name}"`);
}

// sRGB relative luminance and contrast ratio, per WCAG 2.x.
function parseColor(value) {
  const hex = /^#([0-9a-f]{6})$/i.exec(value);
  if (!hex) return null; // rgba() and friends are decorative-only by design
  const n = parseInt(hex[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function luminance([r, g, b]) {
  const channel = (c) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}
function contrast(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const colors = readConst('Colors');
const pairs = readConst('ContrastPairs');
const decorative = new Set(readConst('DecorativeTokens'));

const failures = [];
const rows = [];

for (const scheme of Object.keys(colors)) {
  const palette = colors[scheme];
  for (const { fg, bg, min, use } of pairs) {
    const a = parseColor(palette[fg] ?? '');
    const b = parseColor(palette[bg] ?? '');
    if (!a || !b) {
      failures.push(`${scheme}: ${fg} on ${bg} — not a #RRGGBB colour (pairs need opaque hex)`);
      continue;
    }
    const ratio = contrast(a, b);
    const ok = ratio >= min;
    rows.push(`${ok ? 'ok  ' : 'FAIL'} ${scheme.padEnd(5)} ${`${fg} on ${bg}`.padEnd(28)} ${ratio.toFixed(2).padStart(5)} ≥ ${min}  ${use}`);
    if (!ok) failures.push(`${scheme}: ${fg} on ${bg} is ${ratio.toFixed(2)}:1, needs ${min}:1 (${use})`);
  }
}

// Every token, in every scheme, must be either checked or explicitly decorative.
const checked = new Set(pairs.flatMap((p) => [p.fg, p.bg]));
const allTokens = new Set(Object.values(colors).flatMap((palette) => Object.keys(palette)));
for (const token of allTokens) {
  if (!checked.has(token) && !decorative.has(token)) {
    failures.push(`token "${token}" is in no ContrastPairs entry and not in DecorativeTokens`);
  }
}

// ScreenColors.text is a deprecated, scheme-independent icon colour (the Photo
// step's camera glyph) — as a non-text indicator it needs 3:1 on both pages.
const screen = readConst('ScreenColors');
for (const scheme of Object.keys(colors)) {
  const ratio = contrast(parseColor(screen.text), parseColor(colors[scheme].background));
  const ok = ratio >= 3;
  rows.push(`${ok ? 'ok  ' : 'FAIL'} ${scheme.padEnd(5)} ${'ScreenColors.text on background'.padEnd(28)} ${ratio.toFixed(2).padStart(5)} ≥ 3  camera icon (deprecated)`);
  if (!ok) failures.push(`${scheme}: ScreenColors.text on background is ${ratio.toFixed(2)}:1, needs 3:1`);
}

console.log(rows.join('\n'));
if (failures.length) {
  console.error(`\nContrast check failed:\n  ${failures.join('\n  ')}`);
  process.exit(1);
}
console.log(`\nContrast check passed: ${rows.length} pairs across ${Object.keys(colors).length} schemes.`);
