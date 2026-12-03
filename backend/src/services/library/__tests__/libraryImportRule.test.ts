import fs from 'fs';
import path from 'path';
import ts from 'typescript';

/**
 * libraryPeople.ts and libraryAccess.ts import NOTHING at run time (LB2.3, CC-20261201-hn2n; D1). The production check
 * transpiles these two exact files and runs them in a fresh Node process with its own query function, so a run-time import
 * would either fail there or run code the check did not mean to run. Type-only imports are erased and are fine.
 *
 * The rule is checked on the parsed source (not a regex): every import declaration must be `import type`, or have only
 * type-only specifiers; there is no `export ... from`, no `require(...)`, no dynamic `import(...)`, and no `import x = require()`.
 * The same check also runs on the transpiled JavaScript, which must contain no `require(` at all.
 */
const FILES = ['libraryPeople.ts', 'libraryAccess.ts'];

function runtimeImports(file: string): string[] {
  const text = fs.readFileSync(file, 'utf8');
  const src = ts.createSourceFile(file, text, ts.ScriptTarget.ES2020, true, ts.ScriptKind.TS);
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node)) {
      const clause = node.importClause;
      const typeOnly = !!clause && (clause.isTypeOnly
        || (!clause.name && !!clause.namedBindings && ts.isNamedImports(clause.namedBindings) && clause.namedBindings.elements.every((e) => e.isTypeOnly)));
      if (!typeOnly) found.push('import ' + node.moduleSpecifier.getText(src));
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier && !node.isTypeOnly) {
      found.push('export from ' + node.moduleSpecifier.getText(src));
    } else if (ts.isImportEqualsDeclaration(node) && !node.isTypeOnly) {
      found.push('import = ' + node.moduleReference.getText(src));
    } else if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword
      || (ts.isIdentifier(node.expression) && node.expression.text === 'require'))) {
      found.push('call ' + node.getText(src).slice(0, 60));
    }
    ts.forEachChild(node, visit);
  };
  visit(src);
  return found;
}

describe('libraryPeople.ts and libraryAccess.ts import nothing at run time', () => {
  test.each(FILES.map((f) => [f]))('%s has only type-only imports', (name) => {
    expect(runtimeImports(path.join(__dirname, '..', name))).toEqual([]);
  });

  test.each(FILES.map((f) => [f]))('%s transpiles to JavaScript with no require', (name) => {
    const out = ts.transpileModule(fs.readFileSync(path.join(__dirname, '..', name), 'utf8'),
      { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
    expect(out).not.toMatch(/\brequire\s*\(/);
    expect(out).not.toMatch(/\bimport\s*\(/);
  });

  test('the checker itself catches each kind of run-time import', () => {
    const tmp = path.join(require('os').tmpdir(), `lb23-import-rule-${process.pid}.ts`);
    const cases = [
      "import { x } from './a';", "import x from './a';", "import * as x from './a';", "import './a';", "import { type A, b } from './a';",
      "export { x } from './a';", "const x = require('./a');", "const x = import('./a');", "import x = require('./a');",
    ];
    try {
      for (const c of cases) { fs.writeFileSync(tmp, c); expect([c, runtimeImports(tmp).length]).toEqual([c, 1]); }
      fs.writeFileSync(tmp, "import type { A } from './a';\nimport { type B } from './b';\nexport type { C } from './c';");
      expect(runtimeImports(tmp)).toEqual([]);
    } finally { fs.rmSync(tmp, { force: true }); }
  });
});
