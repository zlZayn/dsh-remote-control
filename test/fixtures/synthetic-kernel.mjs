// Synthetic kernel images for testing scripts/check-kernel.mjs.
//
// The real check parses real PE/ELF files; without these builders a broken parser or a
// forgotten import table would still pass every test, because the shipped kernels are
// benign. Each builder produces the smallest byte image the checker will accept.

/** Minimal PE32+ with one .idata section holding the import and delay-import tables. */
export function buildPe({ importNames = [], delayNames = [], importRva = 0x1000, delayRva = 0x1100 } = {}) {
  const buf = Buffer.alloc(0x1200);
  buf.write('MZ', 0, 'latin1');
  buf.writeUInt32LE(0x40, 0x3c);
  buf.write('PE\0\0', 0x40, 'latin1');
  const peAt = 0x40;
  buf.writeUInt16LE(0x8664, peAt + 4);
  buf.writeUInt16LE(1, peAt + 6);
  buf.writeUInt16LE(0xf0, peAt + 20);
  const optAt = peAt + 24;
  buf.writeUInt16LE(0x20b, optAt);
  const dirAt = optAt + 112;
  const sectionAt = optAt + 0xf0;
  buf.write('.idata\0\0', sectionAt, 'latin1');
  buf.writeUInt32LE(0x1000, sectionAt + 8);
  buf.writeUInt32LE(0x1000, sectionAt + 12);
  buf.writeUInt32LE(0x1000, sectionAt + 16);
  buf.writeUInt32LE(0x200, sectionAt + 20);
  const offsetOf = (va) => va - 0x1000 + 0x200;
  let stringVa = 0x1400;
  const putString = (text) => {
    const va = stringVa;
    buf.write(`${text}\0`, offsetOf(va), 'latin1');
    stringVa += text.length + 9;
    return va;
  };
  if (importNames.length) {
    buf.writeUInt32LE(importRva, dirAt + 8);
    importNames.forEach((name, i) => {
      const at = offsetOf(importRva + i * 20);
      buf.writeUInt32LE(putString(name), at + 12);
    });
  }
  if (delayNames.length) {
    buf.writeUInt32LE(delayRva, dirAt + 13 * 8);
    delayNames.forEach((name, i) => {
      const at = offsetOf(delayRva + i * 32);
      buf.writeUInt32LE(putString(name), at + 4);
    });
  }
  return buf;
}

/** Minimal ELF64 image carrying the given GLIBC symbol versions. */
export function buildElf(glibc = ['GLIBC_2.2.5', 'GLIBC_2.34']) {
  const buf = Buffer.alloc(0x400);
  buf.write('\u007fELF', 0, 'latin1');
  buf[4] = 2;
  buf.writeUInt16LE(0x3e, 18);
  buf.write(glibc.map((v) => `${v}\0`).join(''), 0x100, 'latin1');
  return buf;
}
