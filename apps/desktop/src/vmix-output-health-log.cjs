'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const { sanitizeOutputMetrics } = require('./vmix-output-metrics.cjs');

// Diagnostics are outside the media worker. Two bounded files, no URLs,
// credentials, caster names or frame contents; never queue unbounded I/O.
function createOutputHealthLog(directory, { maxBytes = 4 * 1024 * 1024, now = Date.now } = {}) {
  const file = path.join(directory, 'native-output-health.jsonl');
  let busy = false;
  return async function record(id, state, value) {
    const metrics = sanitizeOutputMetrics(value);
    if (busy || !metrics || !/^[a-f0-9]{24}$/.test(id) || !['waiting','connecting','source','unavailable','restarting'].includes(state)) return false;
    busy = true;
    try {
      const line = JSON.stringify({ at: now(), output: id, route: 'NDI', engine: 'node', state, ...metrics }) + '\n';
      const size = await fs.stat(file).then(s => s.size, e => { if (e.code === 'ENOENT') return 0; throw e; });
      if (size + Buffer.byteLength(line) > maxBytes) {
        await fs.rm(file + '.1', { force: true });
        await fs.rename(file, file + '.1');
      }
      await fs.appendFile(file, line, { mode: 0o600 });
      return true;
    } catch { return false; }
    finally { busy = false; }
  };
}
module.exports = { createOutputHealthLog };
