'use strict';
const fs = require('node:fs');
const path = require('node:path');
const ROOT = 'D:\\CastLink';
function within(candidate, parent) {
  return path.win32.resolve(candidate).toLowerCase().startsWith(path.win32.resolve(parent).toLowerCase() + '\\');
}
function enforceStorage(source, output) {
  if (process.platform !== 'win32' || !fs.existsSync('D:\\AGENTS.md') ||
      !fs.readFileSync('D:\\AGENTS.md', 'utf8').includes('Workstation project storage policy')) return;
  if (!(within(source, ROOT + '\\Work') || path.win32.resolve(source).toLowerCase() === (ROOT + '\\Source').toLowerCase())) {
    throw Error('CastLink build source must be D:\\CastLink\\Source or under D:\\CastLink\\Work');
  }
  if (output !== undefined && (!within(output, ROOT) || within(output, ROOT + '\\History'))) {
    throw Error('CastLink build output must be under D:\\CastLink, outside History');
  }
  for (const [drive, minimum] of [['C:\\', 20], ['D:\\', 100]]) {
    const stats = fs.statfsSync(drive, {bigint:true});
    if (stats.bavail * stats.bsize < BigInt(minimum) * 1024n ** 3n) throw Error('Insufficient build disk space on ' + drive);
  }
  const temp = ROOT + '\\Temp';
  fs.mkdirSync(temp, {recursive:true});
  process.env.TEMP = process.env.TMP = temp;
}
module.exports = {enforceStorage, within};
