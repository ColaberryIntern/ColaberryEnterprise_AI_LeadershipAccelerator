/**
 * design_token_drift_scan: load the TypeScript pre-processor only when a scan runs (CC-20261218-cd73).
 *
 * The backend loads this tool's handler at boot (domainToolRunService lists every executor), and the
 * TypeScript compiler is about 10 MB of JavaScript. Requiring it lazily keeps boot unchanged. The
 * package is already installed in the image: the root `npm ci` installs the workspace's typescript,
 * and nothing new is added to package.json.
 *
 * Only `preProcessFile` is used: it lists a file's static imports, dynamic `import()` calls and
 * `require()` calls without type-checking anything.
 */

/** The one TypeScript API this tool calls. */
export interface TypeScriptSubset {
  readonly version: string;
  preProcessFile(text: string, readImportFiles?: boolean, detectJavaScriptImports?: boolean): {
    importedFiles: Array<{ fileName: string }>;
  };
}

export class ParserUnavailableError extends Error {
  constructor() { super('The TypeScript pre-processor is not installed, so imports cannot be followed.'); this.name = 'ParserUnavailable'; }
}

let cached: TypeScriptSubset | null = null;

export function loadTypeScript(): TypeScriptSubset {
  if (cached) return cached;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- lazy on purpose, see header
    cached = require('typescript') as TypeScriptSubset;
  } catch {
    throw new ParserUnavailableError();
  }
  return cached;
}
