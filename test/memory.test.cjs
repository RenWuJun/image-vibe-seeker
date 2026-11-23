const { test } = require('node:test');
const assert = require('node:assert/strict');
const { memoryInfo, withMetalBudget, macAvailableRAM } = require('../src/memory.cjs');
test('generic memory counters do not treat macOS free pages as available memory', () => {
  assert.equal(memoryInfo({total: 100, free: 10, available: 60}, 'linux').availableRAMBytes, 60 * 1024);
  assert.equal(memoryInfo({total: 100, free: 10, purgeable: 20}, 'darwin').availableRAMBytes, null);
  assert.equal(memoryInfo({total: 100, free: 10}, 'win32').availableRAMBytes, 10 * 1024);
  assert.equal(memoryInfo({total: 100, free: 90, purgeable: 20}, 'darwin').availableRAMBytes, null);
  assert.equal(memoryInfo({total: 100, free: 10}, 'win32').availableVRAMBytes, null);
});

test('Apple available VRAM is the smaller of available RAM and Metal budget', () => {
  for (const [ram, budget, expected] of [[5e9, 12e9, 5e9], [20e9, 12e9, 12e9], [12e9, 12e9, 12e9], [0, 12e9, 0]])
    assert.equal(withMetalBudget({availableRAMBytes: ram}, budget).availableVRAMBytes, expected);
  for (const budget of [null, undefined, 0, -1, NaN])
    assert.equal(withMetalBudget({availableRAMBytes: 20e9}, budget).availableVRAMBytes, null);
  assert.equal(withMetalBudget({availableRAMBytes: null}, 12e9).availableVRAMBytes, null);
});

test('macOS available RAM includes inactive and speculative pages without double-counting purgeable memory', () => {
  const output = `Mach Virtual Memory Statistics: (page size of 16384 bytes)
Pages free: 50.
Pages inactive: 300.
Pages speculative: 10.
Pages purgeable: 100.
File-backed pages: 200.
Pages occupied by compressor: 70.
`;
  assert.equal(macAvailableRAM(output, 1e9), 360 * 16384);
  assert.equal(macAvailableRAM(output.replace('16384', '4096'), 1e9), 360 * 4096);
  assert.equal(macAvailableRAM(output, 1000), 1000);
  assert.equal(macAvailableRAM(output.replace('Pages inactive: 300.', ''), 1e9), null);
  assert.equal(macAvailableRAM('not vm_stat output', 1e9), null);
  assert.equal(macAvailableRAM(output, null), null);
});
