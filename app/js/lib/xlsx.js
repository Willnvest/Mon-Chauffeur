// Fichier Excel (.xlsx) minimal et valide, généré sur l'appareil (aucun service externe).
// Utilise JSZip (fourni dans app/vendor). Cellules : texte, nombre, ou { v: nombre, fmt: 'eur'|'date' }.

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
  // caractères interdits en XML 1.0
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');

function colName(i) { let s = ''; i++; while (i > 0) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; }

// Excel compte les jours depuis le 30/12/1899
function excelDate(d) {
  const t = d instanceof Date ? d : new Date(String(d).length === 10 ? d + 'T00:00:00Z' : d);
  return t.getTime() / 86400000 + 25569;
}

function cell(v, ref) {
  if (v == null || v === '') return '';
  if (typeof v === 'object' && !(v instanceof Date) && 'v' in v) {
    if (v.v == null || v.v === '') return '';
    if (v.fmt === 'date') return `<c r="${ref}" s="3"><v>${excelDate(v.v)}</v></c>`;
    const n = Number(v.v);
    return `<c r="${ref}" s="${v.fmt === 'eur' ? 2 : 0}"><v>${n}</v></c>`;
  }
  if (v instanceof Date) return `<c r="${ref}" s="3"><v>${excelDate(v)}</v></c>`;
  if (typeof v === 'number' && isFinite(v)) return `<c r="${ref}"><v>${v}</v></c>`;
  return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${esc(v)}</t></is></c>`;
}

function sheetXml(rows) {
  const widths = [];
  rows.forEach((r) => r.forEach((v, j) => {
    const len = String(v && typeof v === 'object' && 'v' in v ? v.v ?? '' : v ?? '').length;
    widths[j] = Math.min(60, Math.max(widths[j] || 8, len + 2));
  }));
  const cols = widths.length ? `<cols>${widths.map((w, j) => `<col min="${j + 1}" max="${j + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>` : '';
  const body = rows.map((r, i) => {
    const cells = r.map((v, j) => {
      const c = cell(v, colName(j) + (i + 1));
      return i === 0 && c ? c.replace('<c ', '<c s="1" ').replace(/ s="\d" s="1"/, ' s="1"') : c;
    }).join('');
    return `<row r="${i + 1}">${cells}</row>`;
  }).join('');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>${cols}<sheetData>${body}</sheetData></worksheet>`;
}

/**
 * @param {any} JSZip  constructeur JSZip
 * @param {{name:string, rows:any[][]}[]} sheets  la première ligne de chaque feuille est l'en-tête
 * @returns {Promise<Blob|Uint8Array>}
 */
export async function xlsx(JSZip, sheets, type = 'blob') {
  const zip = new JSZip();
  const names = sheets.map((s, i) => (s.name || `Feuille${i + 1}`).replace(/[\\/?*[\]:]/g, ' ').slice(0, 31));
  zip.file('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`);
  zip.file('_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
  zip.file('xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${names.map((n, i) => `<sheet name="${esc(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`);
  zip.file('xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`);
  zip.file('xl/styles.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="2"><numFmt numFmtId="164" formatCode="#,##0.00\\ &quot;€&quot;"/><numFmt numFmtId="165" formatCode="dd/mm/yyyy"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="4"><xf xfId="0"/><xf fontId="1" applyFont="1" xfId="0"/><xf numFmtId="164" applyNumberFormat="1" xfId="0"/><xf numFmtId="165" applyNumberFormat="1" xfId="0"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`);
  sheets.forEach((s, i) => zip.file(`xl/worksheets/sheet${i + 1}.xml`, sheetXml(s.rows)));
  return zip.generateAsync({ type, mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', compression: 'DEFLATE' });
}

/** Chargement à la demande des bibliothèques fournies dans app/vendor (pas de CDN, pas de frais) */
const loaded = {};
export function loadScript(src, globalName) {
  if (globalThis[globalName]) return Promise.resolve(globalThis[globalName]);
  return (loaded[src] ||= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src; s.async = true;
    s.onload = () => resolve(globalThis[globalName]);
    s.onerror = () => { delete loaded[src]; reject(new Error('Module indisponible hors connexion, réessayez')); };
    document.head.appendChild(s);
  }));
}
export const getJSZip = () => loadScript('vendor/jszip.min.js', 'JSZip');
export const getPDFLib = () => loadScript('vendor/pdf-lib.min.js', 'PDFLib');
