// tools/build-standalone.mjs -- packs the whole simulator into ONE html file
// that opens straight from disk (double-click), with no server and no install.
//
//   node tools/build-standalone.mjs        -> dist/warehouse-simulator.html
//
// What goes in: the page, every JavaScript module (bundled into one script),
// all sample models and both Excel templates. The Excel library is fetched
// from the internet when the page opens, unless a copy is saved as
// vendor/xlsx.full.min.js, in which case it is packed in too and the file
// also works fully offline. (PDF floor plans always need the internet.)
//
// Re-run this after changing any app file, so the standalone copy matches.

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'dist');
const outFile = path.join(outDir, 'warehouse-simulator.html');

// ---------------------------------------------------------------------------
// Bundle the ES modules into one script. Each module runs inside its own
// function scope (so names can't collide) and hands back its exports; imports
// become reads from those export objects. Handles the import/export forms this
// code base uses: `import { a, b as c } from './x'`, `export function`,
// `export const/let/class`, and `export { a, b }`.
// ---------------------------------------------------------------------------
const IMPORT_RE = /^import\s*\{([^}]*)\}\s*from\s*['"](\.\/[^'"]+)['"];?[ \t]*$/gm;
const order = [];
const seen = new Map(); // file -> 'visiting' | 'done'

function visit(rel) {
  const file = path.join(root, rel);
  if (seen.get(file) === 'done') return;
  if (seen.get(file) === 'visiting') throw new Error(`circular import involving ${rel}`);
  seen.set(file, 'visiting');
  const src = fs.readFileSync(file, 'utf8');
  for (const m of src.matchAll(IMPORT_RE)) visit(m[2]);
  if (/^\s*import\s/m.test(src.replace(IMPORT_RE, ''))) throw new Error(`${rel}: an import form the bundler doesn't understand -- extend tools/build-standalone.mjs`);
  if (/(^|[^\w.$])import\s*\(\s*['"`]/m.test(src)) throw new Error(`${rel}: dynamic import() is not supported by the standalone bundler`);
  seen.set(file, 'done');
  order.push({ rel, src });
}
visit('./app.js');

const varName = (rel) => '__mod_' + rel.replace(/^\.\//, '').replace(/[^a-z0-9]/gi, '_');

function transform({ rel, src }) {
  const exportsList = [];
  let code = src.replace(IMPORT_RE, (_, names, from) => {
    const fields = names.split(',').map((s) => s.trim()).filter(Boolean).map((s) => {
      const [a, b] = s.split(/\s+as\s+/);
      return b ? `${a.trim()}: ${b.trim()}` : a.trim();
    });
    return `const { ${fields.join(', ')} } = ${varName(from)};`;
  });
  code = code.replace(/^export\s+((?:async\s+)?function\*?|const|let|var|class)\s+([A-Za-z_$][\w$]*)/gm, (_, kind, name) => {
    exportsList.push(name);
    return `${kind} ${name}`;
  });
  code = code.replace(/^export\s*\{([^}]*)\};?[ \t]*$/gm, (_, names) => {
    for (const s of names.split(',').map((x) => x.trim()).filter(Boolean)) {
      const [a, b] = s.split(/\s+as\s+/);
      exportsList.push(b ? `${b.trim()}: ${a.trim()}` : a.trim());
    }
    return '';
  });
  if (/^\s*export\s/m.test(code)) throw new Error(`${rel}: an export form the bundler doesn't understand -- extend tools/build-standalone.mjs`);
  return `// ---- ${rel} ----\nconst ${varName(rel)} = (() => {\n${code}\nreturn { ${exportsList.join(', ')} };\n})();\n`;
}

const bundle = order.map(transform).join('\n');

// Text placed inside <script> must not contain "</script" or "<!--".
const scriptSafe = (s) => s.replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '<\\!--');

// ---------------------------------------------------------------------------
// Sample models and Excel templates
// ---------------------------------------------------------------------------
const models = {};
for (const f of fs.readdirSync(path.join(root, 'models')).filter((x) => x.endsWith('.json')).sort()) {
  models[`models/${f}`] = JSON.parse(fs.readFileSync(path.join(root, 'models', f), 'utf8'));
}

let html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const replaceOnce = (from, to, what) => {
  if (html.split(from).length !== 2) throw new Error(`index.html: expected exactly one ${what}`);
  html = html.replace(from, () => to);
};

for (const name of ['warehouse-model-template-BLANK.xlsx', 'warehouse-model-template-EXAMPLE.xlsx']) {
  const b64 = fs.readFileSync(path.join(root, 'templates', name)).toString('base64');
  replaceOnce(`href="templates/${name}" download`, `href="data:application/vnd.openxmlformats-officedocument.spreadsheetml.sheet;base64,${b64}" download="${name}"`, `link to templates/${name}`);
}

const vendorXlsx = path.join(root, 'vendor', 'xlsx.full.min.js');
const xlsxTag = '<script src="https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js"></script>';
let offlineExcel = false;
if (fs.existsSync(vendorXlsx)) {
  replaceOnce(xlsxTag, `<script>${scriptSafe(fs.readFileSync(vendorXlsx, 'utf8'))}</script>`, 'Excel library script tag');
  offlineExcel = true;
}

const builtOn = new Date().toISOString().slice(0, 10);
replaceOnce('<title>', `<!-- Warehouse Simulator, standalone build ${builtOn}. Generated by tools/build-standalone.mjs -- edit the source files, not this one. -->\n<title>`, '<title> tag');
// The standalone file is the download itself, so drop the "download the standalone file" link
html = html.replace(/<p class="hint" id="standaloneDownload">[\s\S]*?<\/p>/, '');

// Inserted last: the bundled code contains strings like "<title>" itself
const embedded = `<script>window.__STANDALONE__ = true;\nwindow.__EMBEDDED_MODELS__ = ${scriptSafe(JSON.stringify(models))};</script>`;
replaceOnce('<script src="config.js"></script>\n', '', 'config.js script tag');
replaceOnce('<script type="module" src="app.js"></script>', `${embedded}\n<script type="module">\n${scriptSafe(bundle)}</script>`, 'app.js script tag');

fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(outFile, html);
const kb = Math.round(fs.statSync(outFile).size / 1024);
console.log(`Built ${path.relative(root, outFile)} (${kb} KB): ${order.length} modules, ${Object.keys(models).length} sample models, 2 templates.`);
console.log(offlineExcel
  ? 'Excel library packed in: Excel import/export works offline.'
  : 'Excel library will load from the internet (save it as vendor/xlsx.full.min.js and rebuild to work offline).');
