// Ratchet for user-facing text that bypasses shared/presentation/catalog.v1.json
// (audit finding C08, issue #383). Each surface listed in the baseline has been
// moved to the catalogue; its count of remaining literal text may only fall.
//
//   node scripts/presentation-literals.mjs            report and compare
//   node scripts/presentation-literals.mjs --update   rewrite the baseline
//
// The count is a heuristic, not a parser of intent: it finds text that reads as
// words (a capitalised word, or several plain lower-case words). Identifiers,
// class lists, catalogue keys, symbol names and formatted values do not count.
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';

const root = fileURLToPath(new URL('../', import.meta.url));
export const baselinePath = 'shared/presentation/literal-baseline.v1.json';

const capitalisedWord = /(^|[\s“"'(/·])\p{Lu}\p{Ll}/u;
const plainWords = /^\p{Ll}+(?: \p{Ll}+)+[.…:]?$/u;
export const readsAsWords = (text) =>
  capitalisedWord.test(text) || plainWords.test(text.trim());

/** Calls whose string arguments are keys or class names, never display text. */
const keyCalls = new Set(['message', 'semanticAction', 'cn', 'cva']);
const classAttributes = new Set(['className', 'class']);

function webLiterals(path, source) {
  const file = ts.createSourceFile(
    path,
    source,
    ts.ScriptTarget.Latest,
    true,
    path.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const found = [];
  const record = (node, text) => {
    if (!readsAsWords(text)) return;
    const { line } = file.getLineAndCharacterOfPosition(node.getStart(file));
    found.push({ line: line + 1, text: text.trim().replace(/\s+/g, ' ') });
  };
  const visit = (node) => {
    if (
      ts.isImportDeclaration(node) ||
      ts.isExportDeclaration(node) ||
      ts.isLiteralTypeNode(node) ||
      (ts.isJsxAttribute(node) && classAttributes.has(node.name.getText(file)))
    )
      return;
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      keyCalls.has(node.expression.text)
    )
      return;
    if (ts.isJsxText(node)) record(node, node.text);
    else if (
      ts.isStringLiteral(node) ||
      ts.isNoSubstitutionTemplateLiteral(node)
    ) {
      // A directive prologue ('use client') is not text.
      if (!ts.isExpressionStatement(node.parent)) record(node, node.text);
    } else if (ts.isTemplateExpression(node)) {
      record(
        node,
        [node.head.text, ...node.templateSpans.map((s) => s.literal.text)].join(
          '…',
        ),
      );
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

function swiftLiterals(source) {
  const found = [];
  source.split('\n').forEach((line, index) => {
    if (/^\s*\/\//.test(line)) return;
    // Interpolated values are not text; drop them before reading the literal.
    const code = line.replace(/\\\((?:[^()]|\([^()]*\))*\)/g, '…');
    for (const match of code.matchAll(/"((?:[^"\\]|\\.)*)"/g))
      if (readsAsWords(match[1]))
        found.push({ line: index + 1, text: match[1] });
  });
  return found;
}

/** Remaining literal display text in one source file. */
export function literalText(path, source) {
  return path.endsWith('.swift')
    ? swiftLiterals(source)
    : webLiterals(path, source);
}

export const loadBaseline = () =>
  JSON.parse(readFileSync(resolve(root, baselinePath), 'utf8'));

/** Current counts for the files the baseline tracks. */
export function currentCounts(baseline = loadBaseline()) {
  return Object.fromEntries(
    Object.keys(baseline.files).map((path) => [
      path,
      literalText(path, readFileSync(resolve(root, path), 'utf8')),
    ]),
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const baseline = loadBaseline();
  const current = currentCounts(baseline);
  if (process.argv.includes('--update')) {
    for (const [path, found] of Object.entries(current))
      baseline.files[path] = found.length;
    writeFileSync(
      resolve(root, baselinePath),
      `${JSON.stringify(baseline, null, 2)}\n`,
    );
    console.log(`Updated ${baselinePath}.`);
  } else {
    let changed = false;
    for (const [path, found] of Object.entries(current)) {
      const allowed = baseline.files[path];
      const mark = found.length === allowed ? ' ' : '!';
      changed ||= found.length !== allowed;
      console.log(`${mark} ${found.length}/${allowed} ${path}`);
      for (const { line, text } of found) console.log(`    ${line}: ${text}`);
    }
    if (changed) process.exitCode = 1;
  }
}
