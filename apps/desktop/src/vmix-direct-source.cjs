'use strict';

const { createHash, randomUUID } = require('node:crypto');

function parseDirectLink(value, origin) {
  if (typeof value !== 'string' || value.length > 12000) throw Error('VMIX_SOURCE');
  const url = new URL(value, origin);
  const identity = /^\/output\/(guest-[A-Za-z0-9_-]{1,94})\/?$/.exec(url.pathname)?.[1];
  const studioId = url.searchParams.get('studioId');
  const room = url.searchParams.get('room');
  const source = url.searchParams.get('source') || 'camera';
  const access = new URLSearchParams(url.hash.slice(1)).get('access');
  if (url.origin !== origin || !['https:', 'http:'].includes(url.protocol) || url.username || url.password ||
      !identity || !studioId || !/^[A-Za-z0-9._:-]{6,128}$/.test(studioId) || !room || room.length > 100 ||
      source !== 'camera' || !access || /[\x00-\x20\x7f]/.test(access)) throw Error('VMIX_SOURCE');
  const key = createHash('sha256').update(JSON.stringify([origin, studioId, room, identity, source])).digest('hex').slice(0, 24);
  const livekitUrl = new URL(origin);
  livekitUrl.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  return { direct: true, key, origin, studioId, room, identity, source, access, livekitUrl: livekitUrl.origin };
}

function selectDirectPublications(link, snapshot, participants, sources) {
  const owner = participants.get(link.identity);
  if (!owner || !snapshot) return {};
  const publications = [...owner.trackPublications.values()];
  const video = publications.find(p => p.source === sources.camera);
  const audio = publications.find(p => p.source === sources.microphone);
  return { ...(video ? { video } : {}), ...(audio ? { audio } : {}) };
}

function createDirectSnapshotReader(link, fetcher, signal) {
  const identity = 'output-' + randomUUID();
  let token, checkedAt = 0, revision = 0;
  const request = (url, options) => fetcher(url, { ...options, redirect: 'error', cache: 'no-store',
    signal: AbortSignal.any([signal, AbortSignal.timeout(6000)]) });
  return async () => {
    if (!token || Date.now() - checkedAt >= 30000) {
      const params = new URLSearchParams({ studioId: link.studioId, room: link.room, identity, targetIdentity: link.identity, role: 'output' });
      const response = await request(link.origin + '/api/token?' + params, { headers: { 'x-castlink-view-access': link.access } });
      if (!response.ok) { const error = Error('VMIX_SOURCE_UNAVAILABLE'); error.revoked = [401, 403, 410].includes(response.status); throw error; }
      const data = await response.json();
      if (typeof data.token !== 'string' || !data.token) throw Error('VMIX_SOURCE_UNAVAILABLE');
      token = data.token; checkedAt = Date.now();
    }
    return { token, room: link.room, snapshot: { phase: 'assigned', source: link.source, revision: ++revision } };
  };
}

module.exports = { parseDirectLink, selectDirectPublications, createDirectSnapshotReader };
