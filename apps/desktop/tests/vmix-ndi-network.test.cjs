'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { listNdiInterfaces, createNdiWorkerEnvironment } = require('../src/vmix-ndi-network.cjs');

test('lists distinct non-loopback IPv4 interfaces using the OS adapter names', () => {
  const interfaces = {
    'Loopback': [{ address: '127.0.0.1', family: 'IPv4', internal: true }],
    'Wi-Fi': [{ address: '192.168.1.7', family: 'IPv4', internal: false }, { address: 'fe80::abc', family: 'IPv6', internal: false }],
    'Bridge': [{ address: '192.168.1.7', family: 'IPv4', internal: false }, { address: '0.0.0.0', family: 4, internal: false }],
    'Ethernet': [{ address: '10.20.30.40', family: 4, internal: false }],
  };
  assert.deepEqual(listNdiInterfaces(interfaces), [
    { name: 'Wi-Fi', address: '192.168.1.7' }, { name: 'Ethernet', address: '10.20.30.40' },
  ]);
});

test('overrides only the worker adapter and keeps shared NDI groups and discovery', t => {
  const shared = fs.mkdtempSync(path.join(tmpdir(), 'castlink-ndi-network-test-'));
  t.after(() => fs.rmSync(shared, { force: true, recursive: true }));
  const filename = 'ndi-config.v1.json';
  const source = path.join(shared, filename);
  const original = { ndi: { adapters: { allowed: ['10.20.30.40'] }, groups: { send: 'Studio' }, networks: { discovery: '10.20.30.9' } } };
  fs.writeFileSync(source, '\uFEFF' + JSON.stringify(original));
  const environment = { NDI_CONFIG_DIR: shared, SystemRoot: 'fixture' };
  const worker = createNdiWorkerEnvironment('192.168.1.7', { environment, temporaryDirectory: shared });
  t.after(worker.dispose);
  assert.notEqual(worker.env.NDI_CONFIG_DIR, shared);
  assert.equal(worker.env.SystemRoot, 'fixture');
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(worker.env.NDI_CONFIG_DIR, filename), 'utf8')), {
    ndi: { adapters: { allowed: ['192.168.1.7'] }, groups: { send: 'Studio' }, networks: { discovery: '10.20.30.9' } },
  });
  assert.equal(fs.readFileSync(source, 'utf8'), '\uFEFF' + JSON.stringify(original));
  worker.dispose();
  assert.equal(fs.existsSync(worker.env.NDI_CONFIG_DIR), false);
  assert.equal(fs.existsSync(source), true);
});
