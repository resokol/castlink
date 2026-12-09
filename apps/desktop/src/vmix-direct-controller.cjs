'use strict';

const path = require('node:path');
const { isClientEvent } = require('./ipc-policy.cjs');
const { parseDirectLink } = require('./vmix-direct-source.cjs');

function createDirectNdiController({ client, ipcMain, utilityProcess, trustedOrigins, onMetrics = () => {} }) {
  const outputs = new Map();
  const failures = new Map();
  let disposed = false;
  const status = () => Object.fromEntries([...failures, ...[...outputs].map(([key, output]) => [key, output.state])]);
  function emit() {
    if (!client.isDestroyed()) client.webContents.send('castlink:ndi-direct-status', status());
  }
  function stop(key) {
    const output = outputs.get(key);
    if (!output || output.state === 'stopping') return;
    output.state = 'stopping';
    clearTimeout(output.startup); clearTimeout(output.absent);
    emit();
    output.deadline = setTimeout(() => output.worker.kill(), 10000);
    try { output.worker.postMessage({ action: 'stop' }); } catch { output.worker.kill(); }
  }
  const authorize = event => {
    if (disposed || !isClientEvent(event, client, trustedOrigins)) throw Error('Denied');
  };
  ipcMain.handle('castlink:ndi-direct-status', event => { authorize(event); return status(); });
  ipcMain.handle('castlink:ndi-direct-toggle', (event, value) => {
    authorize(event);
    const origin = new URL(event.senderFrame.url).origin;
    const link = parseDirectLink(value?.url, origin);
    if (outputs.has(link.key)) { stop(link.key); return status(); }
    failures.delete(link.key);
    if (outputs.size >= 8) throw Error('VMIX_BUSY');
    const title = typeof value.name === 'string' ? value.name.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 60) : '';
    const name = `CastLink ${title || link.identity} Camera ${link.key.slice(0, 6)}`;
    const worker = utilityProcess.fork(path.join(__dirname, 'vmix-output-worker.cjs'), [], { stdio: 'ignore', serviceName: 'CastLink NDI output' });
    const output = { worker, state: 'starting' };
    outputs.set(link.key, output);
    output.startup = setTimeout(() => { output.failure = 'error'; stop(link.key); }, 10000);
    worker.on('message', message => {
      if (outputs.get(link.key) !== output || output.state === 'stopping') return;
      if (message?.metrics) { void onMetrics(link.key, output.state, message.metrics); return; }
      if (message?.started) { clearTimeout(output.startup); if (output.state === 'starting') output.state = 'connecting'; }
      if (['waiting', 'connecting', 'source', 'unavailable', 'restarting'].includes(message?.state)) output.state = message.state;
      if (message?.state === 'waiting' && !output.absent) output.absent = setTimeout(() => stop(link.key), 60000);
      if (message?.state && message.state !== 'waiting') { clearTimeout(output.absent); output.absent = undefined; }
      if (message?.state === 'revoked' || message?.state === 'error') {
        output.failure = message.code === 'NDI_RUNTIME_UNAVAILABLE' ? 'runtime-missing' : 'error';
        stop(link.key); return;
      }
      emit();
    });
    worker.once('exit', () => {
      clearTimeout(output.startup); clearTimeout(output.deadline); clearTimeout(output.absent);
      if (outputs.get(link.key) === output) {
        outputs.delete(link.key);
        if (output.failure || output.state !== 'stopping') {
          if (failures.size >= 64) failures.delete(failures.keys().next().value);
          failures.set(link.key, output.failure || 'error');
        }
        emit();
      }
    });
    worker.once('spawn', () => {
      if (outputs.get(link.key) !== output || output.state === 'stopping') return;
      worker.postMessage({ action: 'start', options: { direct: true, mode: 'ndi', origin, link: value.url,
        id: link.key, name, width: 1920, height: 1080, fps: 60, bitrateKbps: 8000 } });
    });
    emit();
    return status();
  });
  return {
    isRunning: () => outputs.size > 0,
    async reset() {
      failures.clear();
      const pending = [...outputs].map(([key, output]) => {
        output.failure = undefined;
        const closed = new Promise(resolve => output.worker.once('exit', resolve));
        stop(key);
        return closed;
      });
      await Promise.all(pending);
    },
    dispose() {
      disposed = true;
      ipcMain.removeHandler('castlink:ndi-direct-status');
      ipcMain.removeHandler('castlink:ndi-direct-toggle');
      return this.reset();
    }
  };
}
module.exports = { createDirectNdiController };
