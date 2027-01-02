// The mechanical checks that replaced prose: kernel artifacts and documented facts.
//
// Each case asserts that a deliberate violation is *caught*. A rule that cannot be seen
// failing is not a rule, so every check has at least one negative case here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkClaims } from '../scripts/check-claims.mjs';
import { checkKernel, forbiddenImport } from '../scripts/check-kernel.mjs';
import { buildPe, buildElf } from './fixtures/synthetic-kernel.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const FIXTURE = {
  'package.json': JSON.stringify({ version: '1.0.0', scripts: { test: 'node --test test/alpha.test.mjs' } }, null, 2),
  'relay.js': "export const VERSION = '1.0.0';\n",
  'README.md': '# facade\n',
  'core/Cargo.toml': '[package]\nname = "core"\nversion = "1.0.0"\n',
  'core/src/main.rs': 'mod config_store;\nmod auth;\n\nfn main() {\n    println!("{}", "ready");\n}\n',
  'core/src/config_store.rs': [
    'pub const ALL_FIELDS: [&str; 2] = [',
    '    "alpha",',
    '    "beta",',
    '];',
    'pub const RESTART_FIELDS: [&str; 1] = ["alpha"];',
    'pub const EDITABLE_FIELDS: [&str; 2] = ["alpha", "lanAccess"];',
    'const KNOWN_CONFIG_KEYS: [&str; 3] = ["alpha", "beta", "hkAlpha"];',
    '',
  ].join('\n'),
  'core/src/config.rs': [
    'pub const DEFAULT_ALPHA: u8 = 1;',
    '',
    'impl Default for Config {',
    '    fn default() -> Self {',
    '        Self {',
    '            alpha: DEFAULT_ALPHA,',
    '            beta: 2,',
    '        }',
    '    }',
    '}',
    '',
  ].join('\n'),
  'docs/CONFIG.md': '| 字段 | 默认值 | 说明 |\n|---|---|---|\n| `alpha` | `1` | x |\n| `beta` | `2` | y |\n',
  'test/alpha.test.mjs': "import { test } from 'node:test';\ntest('noop', () => {});\n",
  'examples/start.sh': '#!/usr/bin/env bash\ntrue\n',
  'examples/start.ps1': '#requires -Version 7.0\n',
  '.agents/notes/2026-01-01-decision.md': '# d\n\n状态：生效\n\n## 替代方案（强制）\n\n- none\n',
};

function fixture(overrides = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-claims-'));
  const files = { ...FIXTURE, ...overrides };
  for (const [rel, body] of Object.entries(files)) {
    if (body === null) continue;
    const abs = path.join(dir, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, body);
  }
  return dir;
}

const withFixture = (overrides, fn) => {
  const dir = fixture(overrides);
  try { fn(dir); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
};

const messages = (findings) => findings.map((f) => `${f.check}: ${f.message}`).join(' | ');

test('the real checkout satisfies every documented-fact check', () => {
  assert.deepEqual(checkClaims(ROOT).map((f) => f.message), []);
});

test('the fixture itself is clean, so negative cases are meaningful', () => {
  withFixture({}, (dir) => assert.deepEqual(checkClaims(dir), []));
});

test('a persisted field added to code but not to CONFIG.md is caught', () => {
  const store = `${FIXTURE['core/src/config_store.rs'].replace('"beta",', '"beta",\n    "gamma",')}`;
  withFixture({ 'core/src/config_store.rs': store.replace('[&str; 2]', '[&str; 3]') }, (dir) => {
    assert.match(messages(checkClaims(dir)), /gamma/);
  });
});

test('a CONFIG.md row for a field that no longer exists is caught', () => {
  const doc = `${FIXTURE['docs/CONFIG.md']}| \`ghost\` | \`3\` | z |\n`;
  withFixture({ 'docs/CONFIG.md': doc }, (dir) => {
    assert.match(messages(checkClaims(dir)), /ghost/);
  });
});

test('an editable field that is neither stored nor virtual is caught', () => {
  const store = FIXTURE['core/src/config_store.rs'].replace('["alpha", "lanAccess"]', '["alpha", "typo"]');
  withFixture({ 'core/src/config_store.rs': store }, (dir) => {
    assert.match(messages(checkClaims(dir)), /typo/);
  });
});

test('a restart field missing from ALL_FIELDS is caught', () => {
  const store = FIXTURE['core/src/config_store.rs'].replace('["alpha"];', '["alpha", "delta"];');
  withFixture({ 'core/src/config_store.rs': store }, (dir) => {
    assert.match(messages(checkClaims(dir)), /delta/);
  });
});

test('`mod auth;` no longer last is caught', () => {
  const main = 'mod auth;\nmod config_store;\n\nfn main() {\n    println!("x");\n}\n';
  withFixture({ 'core/src/main.rs': main }, (dir) => {
    assert.match(messages(checkClaims(dir)), /mod auth/);
  });
});

test('a second stdout println! in the core is caught', () => {
  const main = 'mod config_store;\nmod auth;\n\nfn main() {\n    println!("x");\n    println!("y");\n}\n';
  withFixture({ 'core/src/main.rs': main }, (dir) => {
    assert.match(messages(checkClaims(dir)), /exactly one/);
  });
});

test('a test file missing from the explicit test list is caught', () => {
  withFixture({ 'test/beta.test.mjs': "test('x', () => {});\n" }, (dir) => {
    assert.match(messages(checkClaims(dir)), /beta\.test\.mjs/);
  });
});

test('an AGENTS.md naming a command that does not exist is caught', () => {
  withFixture({ 'AGENTS.md': '- 运行 `npm run does:not:exist`。\n' }, (dir) => {
    assert.match(messages(checkClaims(dir)), /does:not:exist/);
  });
});

test('a note without the decision making-of section is caught', () => {
  withFixture({ '.agents/notes/2026-01-02-bad.md': '# x\n\n状态：生效\n\n- body\n' }, (dir) => {
    assert.match(messages(checkClaims(dir)), /替代方案/);
  });
});

test('a note with an invented status line is caught', () => {
  withFixture({ '.agents/notes/2026-01-03-bad.md': '# x\n\n状态：进行中\n\n## 替代方案（强制）\n' }, (dir) => {
    assert.match(messages(checkClaims(dir)), /line 3/);
  });
});

test('a PowerShell template without #requires is caught', () => {
  withFixture({ 'examples/start.ps1': 'Write-Host hi\n' }, (dir) => {
    assert.match(messages(checkClaims(dir)), /#requires/);
  });
});

test('a maintainer command leaking back into the root README is caught', () => {
  withFixture({ 'README.md': '# facade\n\nRun `npm test`.\n' }, (dir) => {
    assert.match(messages(checkClaims(dir)), /npm test/);
  });
});

test('the shipped kernels pass the artifact checks', () => {
  const { findings, glibcMax } = checkKernel(ROOT);
  assert.deepEqual(findings.map((f) => f.message), []);
  assert.match(glibcMax ?? '', /^GLIBC_2\.\d+$/);
});

test('release-critical CRT imports are recognised', () => {
  for (const name of ['VCRUNTIME140.dll', 'api-ms-win-crt-runtime-l1-1-0.dll', 'MSVCP140.dll', 'ucrtbase.dll']) {
    assert.equal(forbiddenImport(name), true, name);
  }
  for (const name of ['kernel32.dll', 'msvcrt.dll', 'ntdll.dll', 'bcrypt.dll']) {
    assert.equal(forbiddenImport(name), false, name);
  }
});

test('a kernel whose Node host version drifted is caught', () => {
  withFixture({ 'relay.js': "export const VERSION = '9.9.9';\n" }, (dir) => {
    const { findings } = checkKernel(dir);
    assert.match(findings.map((f) => f.message).join(' | '), /relay\.js VERSION 9\.9\.9/);
  });
});

test('a missing kernel binary is caught', () => {
  withFixture({}, (dir) => {
    const { findings } = checkKernel(dir);
    assert.match(findings.map((f) => f.message).join(' | '), /is missing/);
  });
});

// ---- default values: the most drift-prone fact in the config contract -------------

test('a config default that drifted from the Rust Default impl is caught', () => {
  const config = FIXTURE['core/src/config.rs'].replace('DEFAULT_ALPHA: u8 = 1', 'DEFAULT_ALPHA: u8 = 9');
  withFixture({ 'core/src/config.rs': config }, (dir) => {
    assert.match(messages(checkClaims(dir)), /default for alpha is `1` but code says `9`/);
  });
});

test('a documented default that disagrees with a literal default is caught', () => {
  const doc = FIXTURE['docs/CONFIG.md'].replace('| `beta` | `2` | y |', '| `beta` | `3` | y |');
  withFixture({ 'docs/CONFIG.md': doc }, (dir) => {
    assert.match(messages(checkClaims(dir)), /default for beta/);
  });
});

test('a doc cell that names the default constant instead of its value is accepted', () => {
  const doc = FIXTURE['docs/CONFIG.md'].replace('| `alpha` | `1` | x |', '| `alpha` | `DEFAULT_ALPHA` | x |');
  withFixture({ 'docs/CONFIG.md': doc }, (dir) => assert.deepEqual(checkClaims(dir), []));
});

test('another impl whose name starts with Config is not mistaken for the real one', () => {
  const config = FIXTURE['core/src/config.rs'].replace(
    'impl Default for Config {',
    'struct ConfigView;\n\nimpl Default for ConfigView {\n    fn default() -> Self {\n        Self\n    }\n}\n\nimpl Default for Config {',
  );
  withFixture({ 'core/src/config.rs': config.replace('DEFAULT_ALPHA: u8 = 1', 'DEFAULT_ALPHA: u8 = 9') }, (dir) => {
    assert.match(messages(checkClaims(dir)), /default for alpha is `1` but code says `9`/);
  });
});

test('a default shape the checker cannot model is reported, not skipped', () => {
  const config = FIXTURE['core/src/config.rs'].replace('beta: 2,', 'beta: pick_default(),');
  withFixture({ 'core/src/config.rs': config }, (dir) => {
    assert.match(messages(checkClaims(dir)), /cannot model the default of beta/);
  });
});

// ---- stdout contract: comments must not count, real writes must --------------------

test('a comment that mentions println! is not counted as a second stdout write', () => {
  const main = `${FIXTURE['core/src/main.rs']}// the ready line is the only println! on stdout\n`;
  withFixture({ 'core/src/main.rs': main }, (dir) => assert.deepEqual(checkClaims(dir), []));
});

test('a second stdout write through print! is caught', () => {
  const main = `${FIXTURE['core/src/main.rs']}fn extra() {\n    print!("noise");\n}\n`;
  withFixture({ 'core/src/main.rs': main }, (dir) => {
    assert.match(messages(checkClaims(dir)), /exactly one/);
  });
});

// ---- directory-shaped inputs that used to throw or escape the scan ----------------

test('the runtime examples/logs directory does not break the template check', () => {
  const dir = fixture();
  try {
    fs.mkdirSync(path.join(dir, 'examples/logs'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'examples/logs/run.log'), 'noise\n');
    assert.deepEqual(checkClaims(dir), []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a nested instruction file is scanned for command references', () => {
  withFixture({ 'lib/AGENTS.md': '- 运行 `npm run nope`。\n' }, (dir) => {
    assert.match(messages(checkClaims(dir)), /nope/);
  });
});

// ---- kernel parsing: the shipped binaries are benign, so drive it with fixtures ----

function kernelFixture({ importNames = ['KERNEL32.dll'], delayNames = [], glibcDocs = null } = {}) {
  const dir = fixture();
  fs.mkdirSync(path.join(dir, 'bin'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'bin/dsh-remote-core.exe'), buildPe({ importNames, delayNames }));
  fs.writeFileSync(path.join(dir, 'bin/dsh-remote-core-linux-x64'), buildElf());
  if (glibcDocs) {
    fs.mkdirSync(path.join(dir, 'docs'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'docs/ARCHITECTURE.md'), glibcDocs);
  }
  return dir;
}

test('a benign synthetic kernel passes, so the negative cases below mean something', () => {
  const dir = kernelFixture({ delayNames: ['USER32.dll'] });
  try {
    assert.deepEqual(checkKernel(dir).findings.map((f) => f.message), []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a CRT redistributable in the delay-import table is caught', () => {
  const dir = kernelFixture({ delayNames: ['VCRUNTIME140.dll'] });
  try {
    assert.match(checkKernel(dir).findings.map((f) => f.message).join(' | '), /VCRUNTIME140\.dll/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a glibc claim below the binary floor is caught anywhere it is written', () => {
  const dir = kernelFixture({ glibcDocs: '# arch\n\n- Linux 侧需要 glibc ≥ 2.28。\n' });
  try {
    assert.match(checkKernel(dir).findings.map((f) => f.message).join(' | '), /glibc 2\.28/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
