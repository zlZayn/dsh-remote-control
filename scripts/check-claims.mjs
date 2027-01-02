// Assert that facts written in prose still equal the facts in the code.
//
// Every check here replaces a sentence that used to say "remember to keep X in sync with Y".
// A stale document now fails a command instead of misleading the next reader.
//
//   node scripts/check-claims.mjs          # human output, exit 1 on any failure
//   node scripts/check-claims.mjs --json
//
// Zero dependencies. Read-only.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// `lanAccess` is a virtual write key that maps onto `bind`; it is editable but not stored.
const VIRTUAL_EDITABLE_KEYS = ['lanAccess'];
// Directories that never hold repository source or documentation.
const SKIP_DIRS = new Set(['.git', 'node_modules', 'tmp', 'bin', '.runtime', 'target', 'logs']);

function read(root, rel) {
  return fs.readFileSync(path.join(root, rel), 'utf8');
}

function rustStringArray(source, name) {
  const m = new RegExp(`const ${name}: \\[&str; (\\d+)\\] = \\[([\\s\\S]*?)\\];`).exec(source);
  if (!m) return null;
  const items = [...m[2].matchAll(/"([^"]+)"/g)].map((x) => x[1]);
  return { declared: Number(m[1]), items };
}

// Rows of the `| field | default | notes |` table under the CONFIG.md field heading.
// CONFIG.md has several tables whose first column is a field name; only the defaults
// table lists every persisted field.
function markdownFieldTable(source) {
  const header = /^\| 字段 \| 默认值 \|/m.exec(source);
  if (!header) return null;
  const rows = [];
  for (const line of source.slice(header.index).split('\n').slice(2)) {
    if (!line.startsWith('|')) break;
    const cells = line.split('|');
    const name = /^`([A-Za-z][A-Za-z0-9]*)`$/.exec(cells[1]?.trim() ?? '')?.[1];
    // The default cell may be `value` plus prose; the first code span is the default.
    const documented = /`([^`]*)`/.exec(cells[2] ?? '')?.[1] ?? null;
    if (name) rows.push({ name, documented });
  }
  return rows;
}

const snakeCase = (camel) => camel.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);

/** `const NAME: T = value;` lookup, so `port: DEFAULT_PORT` can be resolved. */
function rustConsts(source) {
  const map = new Map();
  const pattern = /(?:pub(?:\([^)]*\))?\s+)?const ([A-Z][A-Z0-9_]*):\s*[^=]+=\s*([^;]+);/g;
  for (const m of source.matchAll(pattern)) map.set(m[1], m[2].trim());
  return map;
}

/** Collapse to one line so a multi-line `vec![...]` is still recognisable. */
const flatten = (expr) => expr.replace(/\s+/g, ' ').trim();

/**
 * Render a Rust default the way CONFIG.md writes it, or null when the shape is not modelled.
 * Callers report null instead of skipping it: a silent skip hides exactly the drift this
 * check exists to catch.
 */
function normalizeDefault(expr, consts, depth = 0) {
  const e = flatten(expr);
  if (depth > 4) return null;
  if (e === 'true' || e === 'false') return e;
  if (/^\d+(?:_\d+)*$/.test(e)) return e.replace(/_/g, '');
  if (/^[A-Z][A-Z0-9_]*$/.test(e)) {
    const value = consts.get(e);
    return value === undefined ? null : normalizeDefault(value, consts, depth + 1);
  }
  if (e === 'String::new()') return '""';
  if (e === 'Vec::new()') return '[]';
  if (/HashMap::new\(\)$/.test(e)) return '{}';
  const literal = /^(?:String::from|to_string)\(\s*"([^"]*)"\s*\)$/.exec(e)?.[1]
    ?? /^"([^"]*)"\.to_string\(\)$/.exec(e)?.[1];
  if (literal !== undefined) return `"${literal}"`;
  const list = /^vec!\[([\s\S]*)\]$/.exec(e);
  if (list) {
    const items = [...list[1].matchAll(/"([^"]*)"(?:\.to_string\(\))?/g)].map((m) => `"${m[1]}"`);
    return `[${items.join(', ')}]`;
  }
  return null;
}

/** Field → { value, raw } read from exactly `impl Default for Config`. */
function rustConfigDefaults(source) {
  // Anchored so `impl Default for ConfigView` cannot be mistaken for the real impl.
  const header = /^impl Default for Config\s*\{/m.exec(source);
  if (!header) return null;
  // The struct literal is `Self { ... }` inside `fn default` — not the `-> Self` return
  // type, and not the impl braces.
  const fnAt = source.indexOf('fn default', header.index);
  if (fnAt === -1) return null;
  const fnBody = source.indexOf('{', fnAt);
  if (fnBody === -1) return null;
  // Search after the function's own brace: `fn default() -> Self {` also contains `Self {`.
  const literal = /Self\s*\{/.exec(source.slice(fnBody + 1));
  if (!literal) return null;
  const open = fnBody + 1 + literal.index + literal[0].length - 1;
  let depth = 0;
  let close = -1;
  for (let i = open; i < source.length; i++) {
    if (source[i] === '{') depth++;
    else if (source[i] === '}' && --depth === 0) { close = i; break; }
  }
  if (close === -1) return null;
  const body = flatten(source.slice(open, close));
  const consts = rustConsts(source);
  const defaults = new Map();
  for (const m of body.matchAll(/([a-z][a-z0-9_]*):\s*(.+?)(?:,\s*(?=[a-z][a-z0-9_]*:)|$)/g)) {
    const raw = m[2].replace(/,\s*$/, '').trim();
    defaults.set(m[1], { raw, value: normalizeDefault(raw, consts) });
  }
  return defaults;
}

function checkConfigFacts(root, add) {
  const store = read(root, 'core/src/config_store.rs');
  const all = rustStringArray(store, 'ALL_FIELDS');
  const restart = rustStringArray(store, 'RESTART_FIELDS');
  const editable = rustStringArray(store, 'EDITABLE_FIELDS');
  const known = rustStringArray(store, 'KNOWN_CONFIG_KEYS');
  if (!all || !restart || !editable || !known) {
    add('ERROR', 'config', 'could not parse ALL_FIELDS/RESTART_FIELDS/EDITABLE_FIELDS/KNOWN_CONFIG_KEYS');
    return;
  }
  for (const [name, group] of [['ALL_FIELDS', all], ['RESTART_FIELDS', restart], ['EDITABLE_FIELDS', editable], ['KNOWN_CONFIG_KEYS', known]]) {
    if (group.declared !== group.items.length) {
      add('ERROR', 'config', `${name} declares [&str; ${group.declared}] but lists ${group.items.length}`);
    }
  }
  const unknownRestart = restart.items.filter((f) => !all.items.includes(f));
  if (unknownRestart.length) add('ERROR', 'config', `RESTART_FIELDS not in ALL_FIELDS: ${unknownRestart.join(', ')}`);
  const unknownEditable = editable.items.filter((f) => !all.items.includes(f) && !VIRTUAL_EDITABLE_KEYS.includes(f));
  if (unknownEditable.length) add('ERROR', 'config', `EDITABLE_FIELDS not in ALL_FIELDS: ${unknownEditable.join(', ')}`);
  const missingKnown = all.items.filter((f) => !known.items.includes(f));
  if (missingKnown.length) add('ERROR', 'config', `ALL_FIELDS missing from KNOWN_CONFIG_KEYS: ${missingKnown.join(', ')}`);

  const documented = markdownFieldTable(read(root, 'docs/CONFIG.md'));
  if (!documented) {
    add('ERROR', 'config', 'docs/CONFIG.md has no `| 字段 |` table');
    return;
  }
  const documentedNames = documented.map((row) => row.name);
  const undocumented = all.items.filter((f) => !documentedNames.includes(f));
  const phantom = documentedNames.filter((f) => !all.items.includes(f));
  if (undocumented.length) add('ERROR', 'config', `ALL_FIELDS missing from docs/CONFIG.md: ${undocumented.join(', ')}`);
  if (phantom.length) add('ERROR', 'config', `docs/CONFIG.md documents fields that do not exist: ${phantom.join(', ')}`);

  // Default values drift more easily than field names, and a wrong default is a silent
  // behaviour change, so compare them against the Rust `Default` impl where it is readable.
  const defaults = rustConfigDefaults(read(root, 'core/src/config.rs'));
  if (!defaults) {
    add('ERROR', 'config', 'core/src/config.rs has no readable `impl Default for Config`');
    return;
  }
  for (const row of documented) {
    const entry = defaults.get(snakeCase(row.name));
    if (!entry) {
      add('ERROR', 'config', `docs/CONFIG.md documents ${row.name} but \`impl Default for Config\` sets no such field`);
      continue;
    }
    if (row.documented === null) continue;
    // Naming the constant instead of its value is a legitimate way to write the cell.
    if (row.documented === entry.raw) continue;
    if (entry.value === null) {
      add('ERROR', 'config', `cannot model the default of ${row.name} from \`${entry.raw}\`; teach scripts/check-claims.mjs this shape`);
      continue;
    }
    if (entry.value !== row.documented) {
      add('ERROR', 'config', `docs/CONFIG.md default for ${row.name} is \`${row.documented}\` but code says \`${entry.value}\``);
    }
  }
}

function checkTestInventory(root, add) {
  const pkg = JSON.parse(read(root, 'package.json'));
  const listed = (pkg.scripts?.test ?? '').split(/\s+/).filter((t) => t.endsWith('.mjs'));
  const onDisk = fs.readdirSync(path.join(root, 'test')).filter((f) => f.endsWith('.test.mjs')).map((f) => `test/${f}`);
  const missing = onDisk.filter((f) => !listed.includes(f));
  const ghosts = listed.filter((f) => !fs.existsSync(path.join(root, f)));
  if (missing.length) add('ERROR', 'tests', `test files not in package.json scripts.test: ${missing.join(', ')}`);
  if (ghosts.length) add('ERROR', 'tests', `package.json scripts.test names missing files: ${ghosts.join(', ')}`);
}

function checkCommandRefs(root, add) {
  const pkg = JSON.parse(read(root, 'package.json'));
  const scripts = Object.keys(pkg.scripts ?? {});
  const agentsFiles = listAgentsFiles(root);
  for (const rel of agentsFiles) {
    const abs = path.join(root, rel);
    if (!fs.existsSync(abs)) continue;
    const text = fs.readFileSync(abs, 'utf8');
    for (const m of text.matchAll(/\bnpm run ([\w:-]+)/g)) {
      if (!scripts.includes(m[1])) add('ERROR', 'commands', `${rel} names a missing npm script: ${m[1]}`);
    }
    for (const m of text.matchAll(/\bnode (scripts[\\/][\w.-]+)/g)) {
      const target = m[1].replace(/\\/g, '/');
      if (!fs.existsSync(path.join(root, target))) add('ERROR', 'commands', `${rel} names a missing script: ${m[1]}`);
    }
  }
}

/** Every injected instruction file, wherever it lives — a new `lib/AGENTS.md` must count too. */
function listAgentsFiles(root, rel = '', out = []) {
  for (const entry of fs.readdirSync(path.join(root, rel), { withFileTypes: true })) {
    const childRel = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) listAgentsFiles(root, childRel, out);
    } else if (entry.name === 'AGENTS.md') {
      out.push(childRel);
    }
  }
  return out;
}

function checkRustStructure(root, add) {
  const main = read(root, 'core/src/main.rs');
  const mods = [...main.matchAll(/^(?:pub(?:\([^)]*\))? )?mod ([a-z_]+);/gm)].map((m) => m[1]);
  if (mods.at(-1) !== 'auth') {
    add('ERROR', 'rust', `core/src/main.rs must declare \`mod auth;\` last; last module is ${mods.at(-1) ?? 'none'}`);
  }
  if (fs.existsSync(path.join(root, 'core/src/lib.rs'))) add('ERROR', 'rust', 'core/src/lib.rs must not exist (single binary crate)');
  const cargo = read(root, 'core/Cargo.toml');
  if (/^\[(lib|\[bin)\]\]/m.test(cargo) || /^\[\[bin\]\]/m.test(cargo) || /^\[lib\]/m.test(cargo)) {
    add('ERROR', 'rust', 'core/Cargo.toml must not declare [lib] or [[bin]]');
  }
  const sources = [];
  const walk = (dir, rel = '') => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const childRel = rel ? `${rel}/${ent.name}` : ent.name;
      if (ent.isDirectory()) walk(path.join(dir, ent.name), childRel);
      else if (ent.name.endsWith('.rs')) sources.push({ rel: childRel, text: fs.readFileSync(path.join(dir, ent.name), 'utf8') });
    }
  };
  walk(path.join(root, 'core/src'));
  // Comments mention `println!` while explaining the rule; only real calls count.
  // Strip block comments, then string and char literals, then line comments — a literal
  // such as `"http://x"` must not swallow the rest of the line, and an inline
  // `/* println!() */` must not count.
  const withoutComments = (text) => text
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/"(?:[^"\\\n]|\\.)*"/g, '""')
    .replace(/\/\/[^\r\n]*/g, '');
  const prints = [];
  for (const src of sources) {
    const code = withoutComments(src.text);
    for (const m of code.matchAll(/(?<![e\w])(?:println|print)!/g)) {
      prints.push(`core/src/${src.rel}:${code.slice(0, m.index).split('\n').length}`);
    }
  }
  if (prints.length !== 1) {
    add('ERROR', 'rust', `core/src must contain exactly one \`println!\` (the ready line on stdout); found ${prints.length}: ${prints.join(', ') || 'none'}`);
  }
}

function checkNotes(root, add) {
  const dir = path.join(root, '.agents/notes');
  if (!fs.existsSync(dir)) return;
  const allowed = ['状态：生效', '状态：被取代', '状态：已否决', '状态：已归档'];
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.md') && f !== 'AGENTS.md' && f !== 'README.md')) {
    const lines = fs.readFileSync(path.join(dir, file), 'utf8').split(/\r?\n/);
    const status = (lines[2] ?? '').trim();
    if (!allowed.includes(status)) {
      add('ERROR', 'notes', `.agents/notes/${file}: line 3 must be one of ${allowed.join(' / ')}, found "${status}"`);
      continue;
    }
    if (status === '状态：被取代' && !/\]\(/.test(lines[3] ?? '')) {
      add('ERROR', 'notes', `.agents/notes/${file}: 状态：被取代 must be followed by a link to the record that replaced it`);
    }
    if (/^\d{4}-\d{2}-\d{2}-/.test(file) && !lines.some((l) => l.startsWith('## 替代方案（强制）'))) {
      add('ERROR', 'notes', `.agents/notes/${file}: a dated decision record needs a \`## 替代方案（强制）\` section`);
    }
  }
}

function checkExampleHeaders(root, add) {
  const dir = path.join(root, 'examples');
  if (!fs.existsSync(dir)) return;
  // Templates may live in subdirectories; `logs/` is created at runtime and is gitignored.
  const walk = (abs, rel = '') => {
    for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
      const childRel = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) walk(path.join(abs, entry.name), childRel);
        continue;
      }
      const text = fs.readFileSync(path.join(abs, entry.name), 'utf8');
      if (entry.name.endsWith('.ps1') && !text.includes('#requires -Version 7.0')) {
        add('ERROR', 'examples', `examples/${childRel}: PowerShell templates must carry \`#requires -Version 7.0\``);
      }
      if (entry.name.endsWith('.sh') && !text.startsWith('#!')) {
        add('ERROR', 'examples', `examples/${childRel}: shell templates must start with a shebang`);
      }
    }
  };
  walk(dir);
}

function checkReadmePurity(root, add) {
  const text = read(root, 'README.md');
  for (const token of ['npm test', 'check-doc-links', 'release.mjs', 'test:rust']) {
    if (text.includes(token)) add('ERROR', 'readme', `README.md is the user facade and must not document maintainer command \`${token}\``);
  }
}

export function checkClaims(root = ROOT) {
  const findings = [];
  const add = (level, check, message) => findings.push({ level, check, message });
  for (const fn of [checkConfigFacts, checkTestInventory, checkCommandRefs, checkRustStructure, checkNotes, checkExampleHeaders, checkReadmePurity]) {
    try {
      fn(root, add);
    } catch (error) {
      add('ERROR', 'internal', `${fn.name} failed: ${error.message}`);
    }
  }
  return findings;
}

function main() {
  const findings = checkClaims();
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify({ ok: !findings.length, findings }, null, 2));
  } else {
    for (const f of findings) console.log(`${f.level} ${f.check}: ${f.message}`);
    console.log(findings.length ? `PROBLEMS=${findings.length}` : 'CLAIMS OK');
  }
  process.exit(findings.length ? 1 : 0);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) main();
