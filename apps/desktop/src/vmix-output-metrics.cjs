'use strict';
/** Fixed-size operational diagnostics from a local worker. */
function sanitizeOutputMetrics(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  const result = {};
  for (const field of ['inputFps','outputFps','width','height','videoAgeMs','repeated','black','superseded','videoRejected','audioRejected','missedTicks','audioDroppedMs','audioSilenceMs']) {
    const n = value[field];
    if (n === null && ['width','height','videoAgeMs'].includes(field)) result[field] = null;
    else if (typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= 1e9) result[field] = Math.round(n * 10) / 10;
    else return;
  }
  return result;
}
module.exports = { sanitizeOutputMetrics };
