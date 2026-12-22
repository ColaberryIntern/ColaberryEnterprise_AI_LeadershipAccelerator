/** Small .xlsx files for the import tests (BE7.3): shared strings for words, plain values for numbers, as Excel writes them. */
// eslint-disable-next-line @typescript-eslint/no-require-imports -- adm-zip ships no types
const AdmZip = require('adm-zip') as new () => { addFile(name: string, data: Buffer): void; toBuffer(): Buffer };

export function zipOf(files: Record<string, string>): Buffer {
  const zip = new AdmZip();
  for (const [name, text] of Object.entries(files)) zip.addFile(name, Buffer.from(text, 'utf8'));
  return zip.toBuffer();
}

const xml = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function workbook(sheets: string[][][]): Buffer {
  const shared: string[] = [];
  const cell = (v: string, r: number, c: number): string => {
    if (!v) return ''; // Excel leaves empty cells out, so a reader must place cells by their reference
    const ref = `${String.fromCharCode(65 + c)}${r + 1}`;
    if (/^\d+$/.test(v)) return `<c r="${ref}"><v>${v}</v></c>`;
    if (!shared.includes(v)) shared.push(v);
    return `<c r="${ref}" t="s"><v>${shared.indexOf(v)}</v></c>`;
  };
  const files: Record<string, string> = {};
  sheets.forEach((rows, i) => {
    files[`xl/worksheets/sheet${i + 1}.xml`] = `<?xml version="1.0"?><worksheet><sheetData>${rows.map((row, r) => `<row r="${r + 1}">${row.map((v, c) => cell(v, r, c)).join('')}</row>`).join('')}</sheetData></worksheet>`;
  });
  files['xl/sharedStrings.xml'] = `<sst>${shared.map((s) => `<si><t xml:space="preserve">${xml(s)}</t></si>`).join('')}</sst>`;
  return zipOf(files);
}
