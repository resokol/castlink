'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseDirectLink, selectDirectPublications, createDirectSnapshotReader } = require('../src/vmix-direct-source.cjs');
const origin = 'https://node.example';
const url = origin + '/output/guest-alex?studioId=studio-default&room=DEADLOCK#access=fixture';
test('direct camera link is scoped and independent of a caster slot', async () => {
  const link = parseDirectLink(url, origin);
  assert.equal(link.identity, 'guest-alex');
  assert.equal(link.key, parseDirectLink(url.replace('fixture', 'renewed'), origin).key);
  assert.throws(() => parseDirectLink(url, 'https://other.example'));
  assert.throws(() => parseDirectLink(url.replace('#access=fixture', '&source=screen#access=fixture'), origin));
  assert.throws(() => parseDirectLink(url.split('#')[0], origin));
  const sources = { camera: 1, microphone: 2, screen: 3, screenAudio: 4 };
  const camera = { source: 1 }, microphone = { source: 2 }, screen = { source: 3 }, screenAudio = { source: 4 };
  const participants = new Map([
    ['guest-alex', { trackPublications: new Map(Object.entries({ camera, microphone, screen, screenAudio })) }],
    ['guest-other', { trackPublications: new Map([['microphone', { source: 2 }]]) }],
  ]);
  assert.deepEqual(selectDirectPublications(link, {}, participants, sources), { video: camera, audio: microphone });
  assert.deepEqual(selectDirectPublications(link, undefined, participants, sources), {});
  let calls = 0;
  const reader = createDirectSnapshotReader(link, async (request, options) => {
    calls++;
    assert.equal(new URL(request).pathname, '/api/token');
    assert.equal(new URL(request).searchParams.get('targetIdentity'), 'guest-alex');
    assert.equal(options.headers['x-castlink-view-access'], 'fixture');
    assert.equal(options.redirect, 'error');
    return { ok: true, json: async () => ({ token: 'test-token' }) };
  }, new AbortController().signal);
  assert.equal((await reader()).token, 'test-token');
  assert.equal((await reader()).snapshot.revision, 2);
  assert.equal(calls, 1);
  const denied = createDirectSnapshotReader(link, async () => ({ ok: false, status: 403 }), new AbortController().signal);
  await assert.rejects(denied(), { revoked: true });
});
