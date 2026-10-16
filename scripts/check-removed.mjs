#!/usr/bin/env node
// Guard against the retired Industrial Skeuomorphism design creeping back.
// Runs as part of `npm run lint`.
//
// Parses every .ts/.tsx file under src/ with the TypeScript compiler and fails
// (exit 1) if any removed component, token or helper is referenced as code —
// imported, rendered as JSX, or used as a property/identifier — or if a
// removed package is imported. Comments and string text are ignored, so docs
// that mention the old names historically don't trip it.

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

// Identifiers that no longer exist and must not come back.
const REMOVED_NAMES = new Set([
  // Components
  'Panel', // → Section / Sheet
  'Led', // → Badge
  'Screw',
  'Vents',
  'Nameplate', // → AppName
  'AnimatedIcon', // unused Expo-template leftover
  // Tokens and helpers
  'ScreenColors',
  'FontFamilies',
  'FontKind',
  'fontFor',
  'Motion',
  // Theme colour keys of the old palette (as `theme.x` or `'x'`).
  'recessed',
  'groove',
  'highlight',
  'onAccent',
  'success', // old LED colours
  'warning',
]);

// Old colour keys are also caught when used as string literals (themeColor="recessed").
const REMOVED_STRINGS = new Set(['recessed', 'groove', 'highlight', 'onAccent', 'success', 'warning']);

// Packages that were uninstalled with the custom fonts.
const REMOVED_MODULES = ['@expo-google-fonts/inter', '@expo-google-fonts/jetbrains-mono'];

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const srcDir = join(root, 'src');

function sourceFiles(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

const hits = [];

for (const file of sourceFiles(srcDir)) {
  const text = readFileSync(file, 'utf8');
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);

  const report = (node, what) => {
    const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
    hits.push(`${relative(root, file)}:${line + 1}  ${what}`);
  };

  const visit = (node) => {
    if (ts.isIdentifier(node) && REMOVED_NAMES.has(node.text)) {
      report(node, `uses removed name "${node.text}"`);
    } else if (
      ts.isStringLiteral(node) &&
      REMOVED_STRINGS.has(node.text) &&
      !ts.isImportDeclaration(node.parent)
    ) {
      report(node, `uses removed colour key '${node.text}'`);
    } else if (
      ts.isImportDeclaration(node) &&
      ts.isStringLiteral(node.moduleSpecifier) &&
      REMOVED_MODULES.some((m) => node.moduleSpecifier.text.startsWith(m))
    ) {
      report(node, `imports removed package "${node.moduleSpecifier.text}"`);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
}

if (hits.length) {
  console.error(`Removed design-system names are still in use:\n  ${hits.join('\n  ')}`);
  process.exit(1);
}
console.log('Removed-name check passed: no retired components, tokens or packages referenced.');
