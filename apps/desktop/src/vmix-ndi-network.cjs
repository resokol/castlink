'use strict';

const fs = require('node:fs');
const { networkInterfaces, tmpdir } = require('node:os');
const path = require('node:path');

const configFile = 'ndi-config.v1.json';

function listNdiInterfaces(interfaces = networkInterfaces()) {
  const found = new Map();
  for (const [name, addresses] of Object.entries(interfaces)) {
    for (const { address, family, internal } of addresses || []) {
      if (!internal && (family === 'IPv4' || family === 4) && address !== '0.0.0.0' && !found.has(address)) {
        found.set(address, { name, address });
      }
    }
  }
  return [...found.values()];
}

function createNdiWorkerEnvironment(address, { environment = process.env, temporaryDirectory = tmpdir() } = {}) {
  let directory;
  const dispose = () => {
    if (!directory) return;
    try { fs.rmSync(directory, { recursive: true, force: true }); } catch { /* The OS can clean stale temporary files. */ }
  };
  try {
    const programData = environment.ProgramData || environment.PROGRAMDATA;
    const source = environment.NDI_CONFIG_DIR || (programData && path.join(programData, 'NDI'));
    let existing = {};
    if (source) {
      try { existing = JSON.parse(fs.readFileSync(path.join(source, configFile), 'utf8').replace(/^\uFEFF/u, '')); }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
    if (!existing || typeof existing !== 'object' || Array.isArray(existing)) throw new Error('Invalid NDI config');
    const ndi = existing.ndi;
    const config = { ...existing, ndi: { ...ndi, adapters: { ...ndi?.adapters, allowed: [address] } } };
    directory = fs.mkdtempSync(path.join(temporaryDirectory, 'castlink-ndi-network-'));
    // NDI reads these settings on initialization inside the dedicated output worker.
    fs.writeFileSync(path.join(directory, configFile), JSON.stringify(config), { flag: 'wx', mode: 0o600 });
    return { env: { ...environment, NDI_CONFIG_DIR: directory }, dispose };
  } catch (error) {
    dispose();
    throw new Error('VMIX_NDI_CONFIG', { cause: error });
  }
}

module.exports = { listNdiInterfaces, createNdiWorkerEnvironment };
