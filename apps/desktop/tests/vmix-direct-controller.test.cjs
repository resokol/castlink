'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createDirectNdiController } = require('../src/vmix-direct-controller.cjs');
const { parseDirectLink } = require('../src/vmix-direct-source.cjs');

test('two independent camera outputs toggle and stop without the slots panel', async () => {
  const origin = 'https://node.example';
  const handlers = new Map(), workers = [];
  const frame = { url: origin + '/studio' };
  const webContents = { mainFrame: frame, send() {} };
  const client = { webContents, isDestroyed: () => false };
  const event = { sender: webContents, senderFrame: frame };
  const controller = createDirectNdiController({ client, trustedOrigins: new Set([origin]),
    ipcMain: { handle: (key, fn) => handlers.set(key, fn), removeHandler: key => handlers.delete(key) },
    utilityProcess: { fork() {
      const worker = new EventEmitter();
      worker.postMessage = message => { if (message.action === 'start') worker.options = message.options; else queueMicrotask(() => worker.emit('exit')); };
      worker.kill = () => worker.emit('exit');
      workers.push(worker);
      return worker;
    } },
  });
  const toggle = handlers.get('castlink:ndi-direct-toggle');
  const status = handlers.get('castlink:ndi-direct-status');
  const url = identity => origin + '/output/' + identity + '?studioId=studio-default&room=DEADLOCK#access=fixture';
  const a = url('guest-first'), b = url('guest-second');
  const ka = parseDirectLink(a, origin).key, kb = parseDirectLink(b, origin).key;
  try {
    assert.throws(() => toggle({ ...event, senderFrame: { url: origin } }, { url: a }));
    toggle(event, { url: a, name: 'First' });
    toggle(event, { url: b, name: 'Second' });
    for (const worker of workers) { worker.emit('spawn'); worker.emit('message', { started: true }); worker.emit('message', { state: 'source' }); }
    assert.deepEqual(status(event), { [ka]: 'source', [kb]: 'source' });
    assert.equal(workers[0].options.direct, true);
    assert.equal(workers[0].options.mode, 'ndi');
    assert.equal(workers[0].options.fps, 60, 'quick NDI output supports native 60 fps sources');
    toggle(event, { url: a, name: 'First' });
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(status(event), { [kb]: 'source' });
    await controller.reset();
    assert.deepEqual(status(event), {});
    toggle(event, { url: a, name: 'First' });
    workers[2].emit('message', { state: 'error', code: 'NDI_RUNTIME_UNAVAILABLE' });
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(status(event), { [ka]: 'runtime-missing' });
  } finally { await controller.dispose(); }
});
