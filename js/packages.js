import { ZipReader, BlobReader, Uint8ArrayWriter } from '../lib/zip.min.js?v=openhop21';
import { sha256, admitP4Archive } from './p4.js?v=openhop21';

const MAX = 32 * 1024 * 1024;
function requireValid(ok, reason = 'unknown or ambiguous firmware contents') {
  if (!ok) throw new Error(`Cannot use this ZIP: ${reason}.`);
}

async function unpack(blob) {
  requireValid(blob.size > 0 && blob.size <= MAX, 'invalid archive size');
  const reader = new ZipReader(new BlobReader(blob), {useWebWorkers:false});
  try {
    const entries = await reader.getEntries();
    const files = new Map();
    let remaining = MAX;
    requireValid(entries.length > 0 && entries.length <= 32);
    for (const entry of entries) {
      const name = new TextDecoder().decode(entry.rawFilename);
      requireValid(/^[\w.-]+$/.test(name) && !files.has(name) && !entry.encrypted && !entry.directory,
        'invalid or duplicate member');
      remaining -= entry.uncompressedSize;
      requireValid(remaining >= 0 && entry.uncompressedSize > 0, 'empty or oversized member');
      const bytes = await entry.getData(new Uint8ArrayWriter(), {checkSignature:true});
      requireValid(bytes.length === entry.uncompressedSize);
      files.set(name, bytes);
    }
    return files;
  } finally { await reader.close(); }
}

const text = bytes => new TextDecoder('utf-8', {fatal:true}).decode(bytes);
function checkDfu(files) {
  const m = JSON.parse(text(files.get('manifest.json')));
  const app = m?.manifest?.application;
  requireValid(!m.builds && files.size === 3 && app?.bin_file?.endsWith('.bin') &&
    app.dat_file?.endsWith('.dat') && files.has(app.bin_file) && files.has(app.dat_file),
    'expected an application DFU manifest with its BIN and DAT');
}

async function verifyChecksums(files) {
  const seen = new Set();
  for (const line of text(files.get('SHA256SUMS.txt')).trim().split(/\r?\n/)) {
    const match = /^([a-f0-9]{64}) +\*?([\w.-]+)$/.exec(line);
    requireValid(match && !seen.has(match[2]) && files.has(match[2]), 'invalid checksum list');
    seen.add(match[2]);
    requireValid(await sha256(files.get(match[2])) === match[1], `checksum mismatch for ${match[2]}`);
  }
  for (const name of files.keys()) {
    requireValid(['SHA256SUMS.txt','README.txt'].includes(name) || seen.has(name), `missing checksum for ${name}`);
  }
}

export async function inspectZip(blob) {
  const files = await unpack(blob);
  const has = name => files.has(name);
  const file = name => new File([files.get(name)], name);
  const only = names => requireValid([...files.keys()].every(name => names.includes(name)));
  if (!has('SHA256SUMS.txt')) {
    requireValid(has('manifest.json'));
    checkDfu(files);
    return {type:'nrf52', files:[{type:'flash', file:blob}]};
  }
  await verifyChecksums(files);
  const common = ['README.txt','SHA256SUMS.txt'];
  if (has('firmware.zip')) {
    only([...common,'firmware.zip','firmware.hex','firmware.uf2']);
    const inner = file('firmware.zip');
    checkDfu(await unpack(inner));
    return {type:'nrf52', files:[{type:'flash', file:inner}]};
  }
  const layout = ['bootloader.bin','partitions.bin','firmware.bin'];
  requireValid(layout.every(has) && has('firmware.json') !== has('manifest.json'));
  const allowed = [...common,...layout,'ota.txt','firmware.factory.bin'];
  const update = {type:'flash-update', file:file('firmware.bin'), address:0x10000};
  if (has('firmware.json')) {
    only([...allowed,'firmware.json','boot_app0.bin']);
    requireValid(has('firmware.factory.bin') && has('boot_app0.bin'));
    const metadata = JSON.parse(text(files.get('firmware.json')));
    const factory = file('firmware.factory.bin');
    await admitP4Archive(metadata, factory, files);
    return {type:'esp32', chip:'ESP32-P4', environment:metadata.environment, board:metadata.environment, metadata:file('firmware.json'),
      files:[update,{type:'flash-wipe',file:factory,address:0}]};
  }
  only([...allowed,'manifest.json']);
  const m = JSON.parse(text(files.get('manifest.json')));
  requireValid(!m.manifest && typeof m.name === 'string' && m.name.trim() && m.builds?.length === 1);
  const {chipFamily, parts} = m.builds[0];
  const chipId = new Map([['ESP32-S3',9],['ESP32-C6',13],['ESP32',0]]).get(chipFamily);
  requireValid(chipId !== undefined && Array.isArray(parts) && parts.length === layout.length, 'unsupported ESP32 layout');
  const offsets = [chipId === 0 ? 0x1000 : 0,0x8000,0x10000];
  const wipe = layout.map((name,i) => {
    const bytes = files.get(name);
    requireValid(parts.some(p => p.path === name && p.offset === offsets[i]) &&
      offsets[i]+bytes.length <= (offsets[i+1] ?? 0x1000000), 'invalid flash offsets');
    if (i !== 1) requireValid(bytes.length >= 24 && bytes[0] === 0xe9 && bytes[12] === chipId && bytes[13] === 0,
      'ESP image does not match manifest');
    else requireValid(bytes[0] === 0xaa && bytes[1] === 0x50, 'invalid partition table');
    return {type:'flash-wipe',file:file(name),address:offsets[i]};
  });
  return {type:'esp32',chip:chipFamily,environment:m.version?.split('-').at(-1),board:m.name,files:[update,...wipe]};
}
