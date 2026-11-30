import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';

const imageId = /^sha256:[a-f0-9]{64}$/;
const sourceId = /^[a-f0-9]{40}$/;
const stages = new Set(['web-builder', 'web-runtime', 'turntls-builder', 'turntls-runtime']);
const own = (object, key) => Object.prototype.hasOwnProperty.call(object || {}, key);
const versionPattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
const imageReference = /^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,254}$/;
const buildIdentity = /^[A-Za-z0-9][A-Za-z0-9.+_-]{0,127}$/;
const sharedTag = /^castlink-easy-web:[a-f0-9]{40}$/;
const releaseKey = ({tag, id}) => `${tag}\t${id}`;

function semanticVersion(version) {
  if (typeof version !== 'string' || version.length > 128) throw Error('Invalid operator product version');
  const parsed = versionPattern.exec(version);
  const suffix = parsed?.[4]?.split('.') || [];
  if (!parsed || suffix.some(part => /^0\d+$/.test(part))) throw Error('Invalid operator product version');
  return {core: parsed.slice(1, 4).map(part => BigInt(part)), suffix};
}

function compareVersions(left, right) {
  const a = semanticVersion(left), b = semanticVersion(right);
  for (let index = 0; index < a.core.length; index++) {
    if (a.core[index] !== b.core[index]) return a.core[index] > b.core[index] ? 1 : -1;
  }
  if (!a.suffix.length || !b.suffix.length) return Math.sign(b.suffix.length - a.suffix.length);
  for (let index = 0; index < Math.min(a.suffix.length, b.suffix.length); index++) {
    const x = a.suffix[index], y = b.suffix[index];
    if (x === y) continue;
    const nx = /^\d+$/.test(x), ny = /^\d+$/.test(y);
    if (nx && ny) return BigInt(x) > BigInt(y) ? 1 : -1;
    if (nx !== ny) return nx ? -1 : 1;
    return x > y ? 1 : -1;
  }
  return Math.sign(a.suffix.length - b.suffix.length);
}

function validateBuild({tag, id, productVersion, buildId}) {
  if (typeof tag !== 'string' || typeof buildId !== 'string' || !imageReference.test(tag) || !imageId.test(id) || !buildIdentity.test(buildId)) throw Error('Invalid operator build identity');
  semanticVersion(productVersion);
  const source = /^castlink-easy-web:([a-f0-9]{40})$/.exec(tag)?.[1];
  const expected = source ? `${productVersion}-${source.slice(0, 12)}` : tag.split('/').at(-1).split(':').at(-1);
  if (!(buildId === productVersion || buildId.startsWith(`${productVersion}-`)) ||
      (!/@sha256:[a-f0-9]{64}$/.test(tag) && expected !== buildId)) throw Error('Operator build does not match the observed image');
}

function scopedHealthyContainer(docker, scope, tag, id) {
  const container = docker(['compose', '-f', scope, 'ps', '-q', 'web']).trim();
  if (!/^[a-f0-9]{12,64}$/.test(container) ||
      docker(['inspect', container, '--format', '{{.Image}}|{{.Config.Image}}|{{.State.Health.Status}}']).trim() !== `${id}|${tag}|healthy`) {
    throw Error('Scoped healthy web image identity changed');
  }
  return container;
}

export function observeRunningBuild({docker, scope, tag, id}) {
  const container = scopedHealthyContainer(docker, scope, tag, id);
  // Query the app over loopback inside the exact Compose container. A host
  // ingress or another listener cannot provide successful version evidence.
  const command = "fetch('http://127.0.0.1:3000/api/version',{redirect:'error',signal:AbortSignal.timeout(5000)}).then(async response=>{if(!response.ok)process.exit(1);process.stdout.write(await response.text())}).catch(()=>process.exit(1))";
  const {productVersion, buildId} = JSON.parse(docker(['exec', container, 'node', '-e', command]));
  const observed = {tag, id, productVersion, buildId};
  validateBuild(observed);
  if (container !== scopedHealthyContainer(docker, scope, tag, id)) throw Error('Scoped healthy web container changed');
  return observed;
}

export function commitImageHistory(receipt, current, previous) {
  validateBuild(current);
  if (previous) validateBuild(previous);
  const history = receipt.successfulVersions || [];
  const currentKey = releaseKey(current);
  const changed = previous && releaseKey(previous) !== currentKey;
  const priorCommit = history[0] && releaseKey(history[0]) !== currentKey ? history[0] : null;
  const lastGood = changed ? previous : priorCommit || receipt.lastGood || null;
  const seen = new Set();
  const successfulVersions = [current, ...(previous ? [previous] : []), ...history].filter(item => {
    const key = releaseKey(item);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const pendingImages = (receipt.pendingImages || []).filter(item => releaseKey(item) !== currentKey);
  const next = {...receipt, successfulVersions, lastGood, pendingImages};
  const protectedKeys = new Set(protectedImageHistory(next).map(releaseKey));
  next.successfulVersions = successfulVersions.filter((item, index) => index < 256 - protectedKeys.size || protectedKeys.has(releaseKey(item)));
  return next;
}

export function protectedImageHistory(receipt) {
  const [current, ...history] = receipt.successfulVersions || [];
  if (!current) return [];
  const earlier = history.filter(item => compareVersions(item.productVersion, current.productVersion) < 0);
  earlier.sort((a, b) => compareVersions(b.productVersion, a.productVersion));
  const protectedImages = [current];
  for (const item of earlier) {
    if (protectedImages.length === 3) break;
    if (!protectedImages.some(other => compareVersions(item.productVersion, other.productVersion) === 0)) protectedImages.push(item);
  }
  if (receipt.lastGood && !protectedImages.some(item => releaseKey(item) === releaseKey(receipt.lastGood))) protectedImages.push(receipt.lastGood);
  return protectedImages;
}

export function canRetireSuccessfulImage(receipt, tag, id, additionalTags = new Set()) {
  const [current] = receipt.successfulVersions || [];
  const candidate = receipt.successfulVersions?.find(item => item.tag === tag && item.id === id);
  return Boolean(candidate && !sharedTag.test(tag) && compareVersions(candidate.productVersion, current.productVersion) <= 0 &&
    !additionalTags.has(tag) && !protectedImageHistory(receipt).some(item => item.tag === tag) &&
    !receipt.pendingImages?.some(item => item.tag === tag && item.id === id));
}

export function operatorSharedImages(receipt) {
  const confirmed = new Set((receipt.successfulVersions || []).map(releaseKey));
  const unknown = (receipt.unqualifiedSharedImages || []).filter(item => !confirmed.has(releaseKey(item)));
  const references = [...protectedImageHistory(receipt), ...(receipt.pendingImages || []), ...unknown];
  return [...new Map(references.filter(({tag}) => sharedTag.test(tag)).map(({tag, id}) => [releaseKey({tag, id}), {tag, id}])).values()];
}
export function expectedSource(image, explicit = '') {
  const tagged = /:([a-f0-9]{40})$/.exec(image)?.[1] || '';
  if (explicit && !sourceId.test(explicit)) throw Error('Invalid explicit image source');
  if (explicit && tagged && explicit !== tagged) throw Error('Explicit image source does not match immutable tag source');
  return explicit || tagged;
}
function inspect(docker, reference) {
  const image = JSON.parse(docker(['image', 'inspect', reference, '--format', '{{json .}}']));
  if (!imageId.test(image?.Id) || !own(image, 'Parent') || typeof image.Parent !== 'string' || (image.Parent && !imageId.test(image.Parent))) throw Error('Incomplete image identity/parent observation');
  if (imageId.test(reference) && image.Id !== reference) throw Error('Image identity changed');
  return image;
}
function marked(image, source, stage) {
  const labels = image?.Config?.Labels;
  return sourceId.test(source) && labels?.['ru.castlink.image.owner'] === 'castlink' && labels?.['ru.castlink.image.ownership'] === 'castlink-build-v1' && labels?.['ru.castlink.image.source'] === source && stages.has(labels?.['ru.castlink.image.stage']) && (!stage || labels['ru.castlink.image.stage'] === stage);
}
function validEntry(entry) {return imageId.test(entry?.id) && sourceId.test(entry?.source) && stages.has(entry?.stage);}
function validate(receipt, scope = receipt?.scope) {
  if (receipt?.schemaVersion !== 1 || typeof scope !== 'string' || !scope || receipt.scope !== scope || !Array.isArray(receipt.parents) || !receipt.parents.every(validEntry)) throw Error('Invalid parent image receipt or installation scope');
  if (receipt.pendingImages !== undefined && (!Array.isArray(receipt.pendingImages) || receipt.pendingImages.length > 256 ||
      !receipt.pendingImages.every(item => typeof item?.tag === 'string' && imageReference.test(item.tag) && imageId.test(item.id)))) throw Error('Invalid pending operator images');
  if (receipt.unqualifiedSharedImages !== undefined && (!Array.isArray(receipt.unqualifiedSharedImages) ||
      !receipt.unqualifiedSharedImages.every(item => sharedTag.test(item?.tag) && imageId.test(item?.id)))) throw Error('Invalid shared operator images');
  if (receipt.successfulVersions !== undefined) {
    if (!Array.isArray(receipt.successfulVersions) || !receipt.successfulVersions.length || receipt.successfulVersions.length > 256 || typeof receipt.daemon !== 'string' || !receipt.daemon) throw Error('Invalid operator image history');
    receipt.successfulVersions.forEach(validateBuild);
    if (receipt.lastGood) validateBuild(receipt.lastGood);
  }
}
export function registerParentImages({docker, receipt, source, currentImages}) {
  validate(receipt);
  if (!source) return receipt; // Historical short tags cannot prove an expected release source.
  if (!sourceId.test(source)) throw Error('Invalid expected release source');
  const parents = [...receipt.parents];
  if (!Array.isArray(currentImages) || !currentImages.length) throw Error('Loaded release roots are unknown');
  const queue = [...currentImages]; const seen = new Set();
  while (queue.length) {
    const image = inspect(docker, queue.shift());
    if (seen.has(image.Id)) continue; seen.add(image.Id);
    if (image.Parent) queue.push(image.Parent);
    // Descendants inherit labels: only supplied loaded roots and their Parent
    // chain qualify. Exact source/markers remain a separate ownership requirement.
    if (marked(image, source) && !parents.some(entry => entry.id === image.Id)) parents.push({id: image.Id, source, stage: image.Config.Labels['ru.castlink.image.stage']});
  }
  return {...receipt, parents};
}
function layers(image) {
  const result = image?.RootFS?.Layers;
  if (!Array.isArray(result) || !result.length || !result.every(value => typeof value === 'string' && imageId.test(value))) throw Error('Incomplete image filesystem layer observation');
  return result;
}
function protection(docker, currentImages) {
  if (!Array.isArray(currentImages) || !currentImages.length) throw Error('Current image set is unknown');
  const ids = new Set(); const queue = []; const roots = []; const rootImages = []; const ancestors = new Set();
  const addRoot = reference => {const image = inspect(docker, reference); roots.push(layers(image)); rootImages.push({id: image.Id, layers: layers(image)}); if (!ids.has(image.Id)) {ids.add(image.Id); queue.push(image.Id);}};
  currentImages.forEach(addRoot);
  const containers = docker(['ps', '-aq', '--no-trunc']).trim().split(/\r?\n/).filter(Boolean);
  for (const container of containers) {
    const id = docker(['inspect', container, '--format', '{{.Image}}']).trim();
    if (!imageId.test(id)) throw Error('Incomplete container image observation');
    addRoot(id);
  }
  while (queue.length) {
    const image = inspect(docker, queue.shift());
    if (image.Parent) {ancestors.add(image.Parent); if (!ids.has(image.Parent)) {ids.add(image.Parent); queue.push(image.Parent);}}
  }
  return {ids, roots, rootImages, ancestors};
}
export function mayRetireLeafImage({docker, currentImages, tag}) {
  try {
    const protectedImages = protection(docker, currentImages); const image = inspect(docker, tag); const candidate = layers(image);
    if (protectedImages.ancestors.has(image.Id)) return false;
    if (protectedImages.rootImages.some(root => root.id !== image.Id && candidate.length <= root.layers.length && candidate.every((value, index) => value === root.layers[index]))) return false;
    if (protectedImages.ids.has(image.Id) && (!Array.isArray(image.RepoTags) || !image.RepoTags.some(value => typeof value === 'string' && value && value !== tag))) return false;
    return true;
  } catch {return false;}
}
function unreferenced(image) {
  return ['RepoTags', 'RepoDigests'].every(key => own(image, key) && (image[key] === null || (Array.isArray(image[key]) && image[key].length === 0)));
}
export function cleanupParentImages({docker, receipt, currentImages}) {
  validate(receipt);
  const warnings = []; const retained = [];
  if (!receipt.parents.length) return {...receipt, warnings};
  let protectedImages;
  try {protectedImages = protection(docker, currentImages);} catch (error) {return {...receipt, warnings: ['Parent images retained: ' + error.message]};}
  for (const entry of receipt.parents) {
    if (protectedImages.ids.has(entry.id)) {retained.push(entry); continue;}
    try {
      const image = inspect(docker, entry.id);
      if (!marked(image, entry.source, entry.stage) || !unreferenced(image)) {retained.push(entry); continue;}
      const candidateLayers = layers(image);
      // Modern Docker may omit Parent: layer prefixes add a conservative veto.
      if (protectedImages.roots.some(root => candidateLayers.length <= root.length && candidateLayers.every((value, index) => value === root[index]))) {retained.push(entry); continue;}
      docker(['image', 'rm', '--no-prune', entry.id]);
    } catch (error) {retained.push(entry); warnings.push('Owned parent retained for retry: ' + entry.id + ' (' + error.message + ')');}
  }
  return {...receipt, parents: retained, warnings};
}
function callDocker(args) {
  const result = spawnSync('docker', args, {encoding: 'utf8', timeout: 60_000, maxBuffer: 16 * 1024 * 1024});
  if (result.error || result.status !== 0) throw Error('Docker observation/cleanup failed: ' + (result.error?.message || result.stderr || 'exit ' + result.status));
  return result.stdout;
}
function readReceipt(file, scope) {
  if (!fs.existsSync(file)) return {schemaVersion: 1, scope, parents: []};
  if (fs.lstatSync(file).isSymbolicLink()) throw Error('Refusing a symlink parent image receipt');
  const receipt = JSON.parse(fs.readFileSync(file, 'utf8')); validate(receipt, scope); return receipt;
}
function saveReceipt(file, receipt) {
  const temporary = file + '.' + randomUUID() + '.tmp';
  try {
    const {warnings, ...state} = receipt;
    state.sharedImages = operatorSharedImages(state);
    fs.writeFileSync(temporary, JSON.stringify(state) + '\n', {encoding: 'utf8', mode: 0o600, flag: 'wx'});
    if (fs.existsSync(file) && fs.lstatSync(file).isSymbolicLink()) throw Error('Refusing a symlink parent image receipt');
    fs.renameSync(temporary, file);
  } finally {fs.rmSync(temporary, {force: true});}
}
function main(args) {
  const command = args.shift(); const options = {};
  for (let index = 0; index < args.length; index += 2) {if (!args[index]?.startsWith('--') || !args[index + 1]) throw Error('Invalid parent image retention arguments'); options[args[index].slice(2)] = args[index + 1];}
  if (!['register', 'observe', 'begin', 'commit', 'cleanup', 'allow-leaf'].includes(command) || !options.root || !options.scope || !options.image) throw Error('Production image retention requires command, root, scope and image');
  const pending = (options.pending?.trimEnd().split('\n') || []).map(row => row.split('\t'));
  if (pending.some(([tag, id, extra]) => !imageReference.test(tag) || !imageId.test(id) || extra !== undefined)) throw Error('Invalid pending production images');
  if (command === 'observe') {
    console.log(JSON.stringify(observeRunningBuild({docker:callDocker, scope:options.scope, tag:options.image, id:options.identity})));
    return;
  }
  const file = path.join(options.root, '.castlink-production-parent-images.json');
  const receipt = readReceipt(file, options.scope);
  if (command === 'register') {
    if (sharedTag.test(options.image)) return;
    const source = expectedSource(options.image, process.env.CASTLINK_SOURCE_COMMIT || '');
    if (source) saveReceipt(file, registerParentImages({docker: callDocker, receipt, source, currentImages: [options.image]}));
  } else if (command === 'begin' || command === 'commit') {
    const daemon = callDocker(['info', '--format', '{{.ID}}']).trim();
    if (!daemon || (receipt.daemon && receipt.daemon !== daemon)) throw Error('Production Docker daemon changed');
    if (command === 'begin') {
      const candidate = {tag: options.image, id: options.identity};
      if (!imageReference.test(candidate.tag) || !imageId.test(candidate.id)) throw Error('Invalid pending production image');
      const pendingImages = receipt.pendingImages || [];
      if (!pendingImages.some(item => releaseKey(item) === releaseKey(candidate))) {
        if (pendingImages.length === 256) throw Error('Pending production image limit exceeded');
        pendingImages.push(candidate);
      }
      const confirmed = new Set((receipt.successfulVersions || []).map(releaseKey));
      const unqualified = pending.filter(([tag]) => sharedTag.test(tag)).map(([tag, id]) => ({tag, id}));
      const unqualifiedSharedImages = [...new Map([...(receipt.unqualifiedSharedImages || []), ...unqualified]
        .filter(item => !confirmed.has(releaseKey(item))).map(item => [releaseKey(item), item])).values()];
      saveReceipt(file, {...receipt, daemon, pendingImages, unqualifiedSharedImages});
      return;
    }
    const current = observeRunningBuild({docker:callDocker, scope:options.scope, tag:options.image, id:options.identity});
    const previous = options.previous ? JSON.parse(options.previous) : null;
    saveReceipt(file, commitImageHistory({...receipt, daemon}, current, previous));
  } else {
    const current = receipt.successfulVersions?.[0];
    if (!current || current.tag !== options.image || receipt.daemon !== callDocker(['info', '--format', '{{.ID}}']).trim()) throw Error('No verified current production image history');
    scopedHealthyContainer(callDocker, options.scope, current.tag, current.id);
    const config = JSON.parse(callDocker(['compose', '-f', options.scope, 'config', '--format', 'json']));
    if (!config?.services || !Object.keys(config.services).length || Object.values(config.services).some(service => typeof service.image !== 'string' || !service.image)) throw Error('Incomplete current Compose image observation');
    const configured = new Set(Object.values(config.services).map(service => service.image));
    const historyImages = protectedImageHistory(receipt).map(item => item.id);
    const pendingRoots = pending.filter(([tag, id]) => command !== 'allow-leaf' || !canRetireSuccessfulImage(receipt, tag, id, configured)).map(([, id]) => id);
    const currentImages = [...new Set([...configured, ...historyImages, ...pendingRoots, ...operatorSharedImages(receipt).map(item => item.id), ...(receipt.pendingImages || []).map(item => item.id)])];
    if (command === 'allow-leaf') {
      if (!canRetireSuccessfulImage(receipt, options.candidate, options.identity, configured) ||
          !mayRetireLeafImage({docker:callDocker, currentImages, tag:options.candidate})) process.exitCode = 1;
      return;
    }
    if (receipt.successfulVersions.some(item => sharedTag.test(item.tag)) || operatorSharedImages(receipt).length) return;
    const result = cleanupParentImages({docker: callDocker, receipt, currentImages});
    saveReceipt(file, result); result.warnings.forEach(warning => console.error(warning));
  }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {main(process.argv.slice(2));} catch (error) {console.error('Parent images retained: ' + error.message); process.exitCode = 1;}
}
