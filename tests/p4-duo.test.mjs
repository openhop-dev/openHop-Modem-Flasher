import test from 'node:test';
import assert from 'node:assert/strict';
import {browserModule} from './modules.mjs';
import {firmwareFixture,hash} from './p4-fixtures.mjs';

const {selectP4Profile,loadCustomP4Bundle}=await browserModule('js/p4.js');
const duoPolicy={boardId:'ethermesh_duo',profiles:[
  {profile:'v3',environment:'ethermesh_duo',minRevision:301,maxRevision:399},
]};
const chip=revision => ({chip:{CHIP_NAME:'ESP32-P4',getChipRevision:async () => revision}});

test('Duo selects its single unsuffixed v3.1-v3.99 target',async () => {
  const selected=await selectP4Profile(chip(302),duoPolicy);
  assert.equal(selected.boardId,'ethermesh_duo');
  assert.equal(selected.environment,'ethermesh_duo');
  assert.equal(selected.profile,'v3');
  assert.equal(selected.chipVariant,'esp32p4');
  assert.equal(selected.revisionLabel,'v3.2');
  assert.equal(selected.label,'v3.1–v3.99 firmware');
});

for(const revision of [301,399]) test(`Duo accepts SDK revision boundary ${revision}`,async () => {
  assert.equal((await selectP4Profile(chip(revision),duoPolicy)).environment,'ethermesh_duo');
});
for(const revision of [0,1,100,199,200,300,400,null,undefined,'302',302.1]) {
  test(`Duo rejects unsupported/unreadable revision ${String(revision)}`,async () => {
    await assert.rejects(selectP4Profile(chip(revision),duoPolicy),/Unsupported|Could not determine/);
  });
}
for(const [name,change] of [
  ['suffix inference',p => {p.profiles[0].environment='ethermesh_duo_v3';}],
  ['another board',p => {p.profiles[0].environment='ethermesh_1w_v3';}],
  ['extra revision family',p => {p.profiles.push({profile:'pre_v3',environment:'ethermesh_duo',minRevision:1,maxRevision:199});}],
  ['widened bounds',p => {p.profiles[0].minRevision=300;}],
]) test(`Duo rejects ${name} before chip access`,async () => {
  const p=structuredClone(duoPolicy);change(p);let reads=0;
  const loader=chip(302);loader.chip.getChipRevision=async () => {reads++;return 302;};
  await assert.rejects(selectP4Profile(loader,p),/Invalid P4 silicon profile/);
  assert.equal(reads,0);
});

for(const wipe of [false,true]) test(`Duo custom ${wipe?'factory':'application'} uses canonical metadata and offsets`,async () => {
  const f=firmwareFixture('ethermesh_duo',true);f.metadata.environment='ethermesh_duo';
  const loader={...chip(302),IS_STUB:true,readFlash:async (a,n) => f.factory.slice(a,a+n)};
  let boardName;
  const image=wipe?f.factory:f.bytes['firmware.bin'];
  const result=await loadCustomP4Bundle(loader,new File([image],'renamed.bin'),
    new File([JSON.stringify(f.metadata)],'firmware.json'),{onTarget:(target,name) => {boardName=name;assert.equal(target.environment,'ethermesh_duo');}});
  assert.equal(boardName,'EtherMesh-Duo');
  assert.equal(result.eraseAll,wipe);
  assert.equal(result.images.length,1);
  assert.equal(result.images[0].address,wipe?0:0x10000);
  assert.equal(hash(new Uint8Array(await result.images[0].data.arrayBuffer())),hash(image));
});
