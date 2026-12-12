// Actual app/backend with simulated serial/network boundaries; no hardware writes.
import test from 'node:test';
import assert from 'node:assert/strict';
import {firmwareFixture,hash} from './p4-fixtures.mjs';
import {appHarness,boundedFlash,candidateTag} from './p4-harness.mjs';

function duoFixture() {
  const f=firmwareFixture('ethermesh_duo',true);
  f.metadata.environment='ethermesh_duo';
  return f;
}
function assetsFor(f) {
  const metadata=JSON.stringify(f.metadata)+'\n';
  const sums=[...Object.entries(f.metadata.parts).map(([name,p]) => `${p.sha256}  ${name}`),
    `${f.metadata.factory.sha256}  firmware.factory.bin`,`${hash(metadata)}  firmware.json`].join('\n')+'\n';
  return Object.fromEntries(Object.entries({'firmware.json':metadata,'SHA256SUMS.txt':sums,
    'firmware.factory.bin':f.factory,'firmware.bin':f.bytes['firmware.bin']})
    .map(([name,data]) => [`ethermesh_duo/${name}`,data]));
}
async function setup(revision=302) {
  const f=duoFixture();
  const result=await appHarness({boardId:'ethermesh_duo',revision,assets:assetsFor(f),installed:f.factory});
  return {...result,f};
}

for(const revision of [301,302,399]) for(const wipe of [false,true]) {
  test(`Duo catalogue revision ${revision} ${wipe?'factory':'checked application'} resolves only its canonical target`,async () => {
    const {app,io,f}=await setup(revision);
    assert.equal(app.selected.version,'v1.5.0');
    app.selected.wipe=wipe;
    await boundedFlash(app);
    assert.equal(app.flashing.error,'');
    assert.equal(io.writes.length,1);
    const write=io.writes[0];
    assert.equal(write.eraseAll,wipe);
    assert.deepEqual(write.fileArray.map(x => x.address),[wipe?0:0x10000]);
    assert.equal(hash(write.fileArray[0].data),wipe?f.metadata.factory.sha256:f.metadata.parts['firmware.bin'].sha256);
    assert.equal(io.reads.length,wipe?0:1);
    assert.ok(io.events.includes('identify')&&io.events.indexOf('identify')<io.events.indexOf('fetch'));
    assert.ok(io.requests.every(url => url.includes(`/${candidateTag}/firmware/ethermesh_duo/`)));
    assert.ok(io.events.indexOf('closed')>io.events.indexOf('write'));
    assert.match(app.flashing.target,/EtherMesh-Duo v3\.1–v3\.99 firmware \(ethermesh_duo\)/);
  });
}
for(const revision of [100,199,300,400]) test(`Duo revision ${revision} cannot download, erase or write`,async t => {
  t.mock.method(console,'error',() => {});
  const {app,io}=await setup(revision);
  await boundedFlash(app);
  assert.match(app.flashing.error,/Unsupported ESP32-P4 revision/);
  assert.deepEqual(io.requests,[]);
  assert.deepEqual(io.writes,[]);
  assert.equal(app.flashing.busy,false);
});
for(const [name,change,reason] of [
  ['missing matching metadata',({io}) => {delete io.assets['ethermesh_duo/firmware.json'];},/unavailable/],
  ['suffixed environment',ctx => {ctx.f.metadata.environment='ethermesh_duo_v3';ctx.io.assets=assetsFor(ctx.f);},/board\/environment/],
  ['another board',ctx => {ctx.f.metadata.board_id='ethermesh_1w';ctx.io.assets=assetsFor(ctx.f);},/board\/environment/],
  ['missing factory',({io}) => {delete io.assets['ethermesh_duo/firmware.factory.bin'];},/unavailable/],
  ['installed contract mismatch',({app,io}) => {app.selected.wipe=false;io.installed=new Uint8Array(io.installed.length);},/installed bootloader\/partition/],
]) test(`Duo ${name} never falls back or writes`,async t => {
  t.mock.method(console,'error',() => {});
  const ctx=await setup();change(ctx);
  await boundedFlash(ctx.app);
  assert.match(ctx.app.flashing.error,reason);
  assert.deepEqual(ctx.io.writes,[]);
  assert.ok(ctx.io.requests.every(url => url.includes('/ethermesh_duo/')));
  assert.equal(ctx.app.flashing.busy,false);
});
for(const factory of [false,true]) test(`Duo custom ${factory?'renamed factory':'application'} confirms the board and uses metadata, not filename`,async () => {
  const f=duoFixture();
  const {app,io}=await appHarness({installed:f.factory});
  const bytes=factory?f.factory:f.bytes['firmware.bin'];
  app.customFirmwareLoad({target:{files:[
    new File([bytes],factory?'renamed.bin':'application-merged.bin'),
    new File([JSON.stringify(f.metadata)],'firmware.json'),
  ]}});
  await boundedFlash(app);
  assert.equal(app.flashing.error,'');
  assert.equal(io.writes.length,1);
  assert.equal(io.writes[0].eraseAll,factory);
  assert.deepEqual(io.writes[0].fileArray.map(x => x.address),[factory?0:0x10000]);
  assert.equal(hash(io.writes[0].fileArray[0].data),hash(bytes));
  assert.deepEqual(io.requests,[]);
  assert.equal(io.confirmations.length,1);
  assert.match(io.confirmations[0],/EtherMesh-Duo/);
  assert.ok(io.events.includes('confirm')&&io.events.indexOf('confirm')<io.events.indexOf('write'));
});
