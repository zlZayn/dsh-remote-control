// Check the two shipped prebuilt kernels without a Rust toolchain: PE/ELF sanity,
// no Windows CRT redistributable dependency, no builder path leak, version agreement,
// and the glibc floor derived from the binary itself rather than from prose.
//
//   node scripts/check-kernel.mjs          # human output, exit 1 on any failure
//   node scripts/check-kernel.mjs --json   # machine output
//
// Zero dependencies. Read-only. Safe to run on any commit.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WIN = 'bin/dsh-remote-core.exe';
const LINUX = 'bin/dsh-remote-core-linux-x64';

// A Windows kernel built with the MSVC toolchain needs a redistributable that a
// stock Windows machine may not have; the shipped kernel must link the GNU CRT only.
const FORBIDDEN_IMPORTS = [/^vcruntime/i, /^msvcp/i, /^ucrtbase/i, /^api-ms-win-crt/i];

/** True when a Windows DLL must not appear in the shipped kernel's import table. */
export function forbiddenImport(name) {
  return FORBIDDEN_IMPORTS.some((re) => re.test(name));
}

function readSection(buf, headerOffset, count) {
  const sections = [];
  for (let i = 0; i < count; i++) {
    const at = headerOffset + i * 40;
    sections.push({
      name: buf.subarray(at, at + 8).toString('latin1').replace(/\0.*$/, ''),
      virtualSize: buf.readUInt32LE(at + 8),
      virtualAddress: buf.readUInt32LE(at + 12),
      rawSize: buf.readUInt32LE(at + 16),
      rawOffset: buf.readUInt32LE(at + 20),
    });
  }
  return sections;
}

function rvaToOffset(sections, rva) {
  for (const s of sections) {
    const span = Math.max(s.virtualSize, s.rawSize);
    if (rva >= s.virtualAddress && rva < s.virtualAddress + span) {
      return s.rawOffset + (rva - s.virtualAddress);
    }
  }
  return -1;
}

function cString(buf, at) {
  if (at < 0 || at >= buf.length) return '';
  const end = buf.indexOf(0, at);
  return buf.subarray(at, end === -1 ? at + 256 : end).toString('latin1');
}

// Imported DLL names from the import table and the delay-load import table.
function peImports(buf) {
  if (buf.subarray(0, 2).toString('latin1') !== 'MZ') throw new Error('missing MZ header');
  const peAt = buf.readUInt32LE(0x3c);
  if (buf.subarray(peAt, peAt + 4).toString('latin1') !== 'PE\0\0') throw new Error('missing PE signature');
  const machine = buf.readUInt16LE(peAt + 4);
  const sectionCount = buf.readUInt16LE(peAt + 6);
  const optionalSize = buf.readUInt16LE(peAt + 20);
  const optAt = peAt + 24;
  const magic = buf.readUInt16LE(optAt);
  const sections = readSection(buf, optAt + optionalSize, sectionCount);
  const dirAt = optAt + (magic === 0x20b ? 112 : 96);
  const names = new Set();
  const descriptorSize = (dirIndex) => (dirIndex === 1 ? 20 : 32);
  const nameOffset = (dirIndex) => (dirIndex === 1 ? 12 : 4);
  for (const dirIndex of [1, 13]) {
    const rva = buf.readUInt32LE(dirAt + dirIndex * 8);
    if (!rva) continue;
    let at = rvaToOffset(sections, rva);
    const size = descriptorSize(dirIndex);
    for (let guard = 0; guard < 512 && at >= 0; guard++, at += size) {
      const nameRva = buf.readUInt32LE(at + nameOffset(dirIndex));
      const allZero = buf.subarray(at, at + size).every((b) => b === 0);
      if (allZero) break;
      if (nameRva) names.add(cString(buf, rvaToOffset(sections, nameRva)));
    }
  }
  return { machine, magic, imports: [...names].filter(Boolean).sort() };
}

function elfFacts(buf) {
  if (buf.subarray(0, 4).toString('latin1') !== '\u007fELF') throw new Error('missing ELF magic');
  const elfClass = buf[4];
  const machine = buf.readUInt16LE(18);
  const found = new Set(buf.toString('latin1').match(/GLIBC_2\.\d+(?:\.\d+)*/g) ?? []);
  return { elfClass, machine, glibc: [...found].sort(compareGlibc) };
}

// Order GLIBC_2.9 before GLIBC_2.34: compare numeric components, not strings.
function compareGlibc(a, b) {
  const norm = (v) => v.replace(/GLIBC_/, '').split('.').map(Number);
  const [x, y] = [norm(a), norm(b)];
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const [p, q] = [x[i] ?? 0, y[i] ?? 0];
    if (p !== q) return p - q;
  }
  return 0;
}

function builderPaths() {
  const home = os.homedir();
  const list = [ROOT, home];
  if (path.sep === '\\') list.push(path.join(home, 'AppData'));
  return [...new Set(list.filter((p) => p && p.length > 6))];
}

function leaks(buf, needle) {
  return buf.includes(Buffer.from(needle, 'utf8')) || buf.includes(Buffer.from(needle, 'utf16le'));
}

// A kernel must never carry the machine it was compiled on. These needles are absent from
// both shipped binaries today, so a hit is a new leak. `C:\` and `/root/` are deliberately
// not checked: they appear legitimately in a remapped build.
const FOREIGN_PATH_NEEDLES = ['\\Users\\', '/Users/', '/home/', 'AppData', '.rustup'];

function checkWindows(buf) {
  const facts = peImports(buf);
  const problems = [];
  if (facts.machine !== 0x8664) problems.push(`PE machine ${facts.machine} is not x86_64 (0x8664)`);
  if (facts.magic !== 0x20b) problems.push(`PE optional magic 0x${facts.magic.toString(16)} is not PE32+`);
  if (!facts.imports.length) problems.push('no imported DLLs parsed; PE import table unreadable');
  for (const name of facts.imports) {
    if (forbiddenImport(name)) problems.push(`imports ${name}`);
  }
  return { facts, problems };
}

function checkLinux(buf) {
  const facts = elfFacts(buf);
  const problems = [];
  if (facts.elfClass !== 2) problems.push(`ELF class ${facts.elfClass} is not 64-bit`);
  if (facts.machine !== 0x3e) problems.push(`ELF machine ${facts.machine} is not x86_64 (0x3e)`);
  if (!facts.glibc.length) problems.push('no GLIBC symbol versions found; cannot derive the platform floor');
  return { facts, problems };
}

export function checkKernel(root = ROOT) {
  const findings = [];
  const add = (level, check, message) => findings.push({ level, check, message });
  const versions = {
    packageJson: JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version,
    cargo: fs.readFileSync(path.join(root, 'core/Cargo.toml'), 'utf8').match(/^version\s*=\s*"([^"]+)"/m)?.[1],
  };
  if (versions.packageJson !== versions.cargo) {
    add('ERROR', 'version', `package.json ${versions.packageJson} != core/Cargo.toml ${versions.cargo}`);
  }
  // Rust reads the version from Cargo.toml at compile time; the Node host hardcodes it,
  // so that one literal is the only place the shipped version can drift.
  const relayVersion = fs.readFileSync(path.join(root, 'relay.js'), 'utf8')
    .match(/^export const VERSION = ['"]([^'"]+)['"]/m)?.[1];
  if (relayVersion !== versions.packageJson) {
    add('ERROR', 'version', `relay.js VERSION ${relayVersion ?? '(missing)'} != package.json ${versions.packageJson}`);
  }

  const binaries = [
    { file: WIN, platform: 'windows' },
    { file: LINUX, platform: 'linux' },
  ];
  let glibcMax = null;
  for (const { file, platform } of binaries) {
    const abs = path.join(root, file);
    if (!fs.existsSync(abs)) { add('ERROR', 'artifact', `${file} is missing`); continue; }
    const buf = fs.readFileSync(abs);
    let result;
    try {
      result = platform === 'windows' ? checkWindows(buf) : checkLinux(buf);
    } catch (error) {
      add('ERROR', 'artifact', `${file}: ${error.message}`);
      continue;
    }
    for (const p of result.problems) add('ERROR', 'artifact', `${file}: ${p}`);
    if (platform === 'linux' && result.facts.glibc.length) glibcMax = result.facts.glibc.at(-1);
    for (const needle of builderPaths()) {
      if (leaks(buf, needle)) add('ERROR', 'path-leak', `${file} embeds the builder path ${needle}`);
    }
    for (const needle of FOREIGN_PATH_NEEDLES) {
      if (leaks(buf, needle)) add('ERROR', 'path-leak', `${file} embeds a foreign build path (${needle})`);
    }
  }
  if (glibcMax) checkGlibcClaims(root, glibcMax, add);
  return { findings, versions, glibcMax };
}

// Every prose claim about the glibc floor must agree with the binary, wherever it is written:
// hand-picked files would let a sixth home drift (docs/ARCHITECTURE.md already carried one).
const SKIP_DIRS = new Set(['.git', 'node_modules', 'tmp', 'bin', '.runtime', 'target']);

function listDocs(root, rel = '', out = []) {
  for (const entry of fs.readdirSync(path.join(root, rel), { withFileTypes: true })) {
    const childRel = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) listDocs(root, childRel, out);
    } else if (/\.md$/i.test(entry.name) || childRel === 'scripts/release.mjs') {
      // Documentation everywhere, plus the release script: it writes the user-facing
      // requirement into the release body, so its wording is a published claim too.
      out.push(childRel);
    }
  }
  return out;
}

function checkGlibcClaims(root, glibcMax, add) {
  const wanted = `GLIBC_${glibcMax.replace(/^GLIBC_/, '')}`;
  for (const rel of listDocs(root)) {
    const text = fs.readFileSync(path.join(root, rel), 'utf8');
    // Ignore fenced code blocks: a transcript such as `ldd (Ubuntu GLIBC 2.35)` is pasted
    // output, not a claim about what this repository requires.
    for (const m of stripFences(text).matchAll(/glibc\s*(?:≥|>=)?\s*(\d+\.\d+)/gi)) {
      if (`GLIBC_${m[1]}` !== wanted) {
        add('ERROR', 'glibc', `${rel} claims glibc ${m[1]} but the binary requires ${wanted}`);
      }
    }
  }
}

/** Drop fenced code blocks so pasted tool output is not read as a requirement. */
function stripFences(text) {
  let fence = null;
  return text.split('\n').map((line) => {
    const marker = /^[ \t]*(`{3,}|~{3,})/.exec(line);
    if (fence) {
      if (marker && marker[1][0] === fence[0] && marker[1].length >= fence.length) fence = null;
      return '';
    }
    if (marker) { fence = marker[1]; return ''; }
    return line;
  }).join('\n');
}

function main() {
  const { findings, versions, glibcMax } = checkKernel();
  const errors = findings.filter((f) => f.level === 'ERROR');
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify({ ok: !errors.length, versions, glibcMax, findings }, null, 2));
  } else {
    for (const f of findings) console.log(`${f.level} ${f.check}: ${f.message}`);
    console.log(`checked ${WIN} + ${LINUX}; version ${versions.packageJson}; glibc floor ${glibcMax ?? 'unknown'}`);
    console.log(errors.length ? `PROBLEMS=${errors.length}` : 'ARTIFACTS OK');
  }
  process.exit(errors.length ? 1 : 0);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) main();
