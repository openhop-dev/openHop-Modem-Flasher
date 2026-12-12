// Catalogue contracts only; release discovery is simulated, with no serial access.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {browserModule} from './modules.mjs';

globalThis.location={host:'localhost',search:''};
const catalog=await browserModule('js/catalog.js');
const baseline=JSON.parse(await readFile(new URL('../config.json',import.meta.url),'utf8'));

test('Duo is one release-gated device with the user image and canonical P4 files',async t => {
  globalThis.localStorage={getItem:() => null,setItem() {}};
  t.mock.method(globalThis,'fetch',async url => url==='/config.json'
    ?new Response(JSON.stringify(baseline))
    :new Response(JSON.stringify(['v1.4.2','v1.5.0-rc1','main','v1.5.0'].map(tag_name => ({tag_name})))));
  const loaded=await catalog.loadCatalog();
  const matching=loaded.device.filter(d => d.name==='EtherMesh-Duo');
  assert.equal(matching.length,1,'add exactly one physical Duo choice');
  const device=matching[0],firmware=device.firmware[0];
  assert.equal(device.maker,'meshsmith');
  assert.equal(device.slug,'ethermesh-duo');
  assert.equal(device.type,'esp32');
  assert.equal(device.image,'/img/meshsmith_ethermesh_duo.webp');
  const image=await readFile(new URL('../img/meshsmith_ethermesh_duo.webp',import.meta.url));
  assert.equal(image.subarray(0,4).toString(),'RIFF');
  assert.equal(image.subarray(8,12).toString(),'WEBP');
  assert.equal(firmware.minimumRelease,'v1.5.0');
  assert.deepEqual(firmware.silicon,{boardId:'ethermesh_duo',profiles:[
    {profile:'v3',environment:'ethermesh_duo',minRevision:301,maxRevision:399},
  ]});
  assert.deepEqual(Object.keys(firmware.version),['v1.5.0']);
  assert.equal(catalog.defaultFirmwareVersion(firmware),'v1.5.0');
  const version=firmware.version['v1.5.0'];
  assert.deepEqual(version.files.map(({type,name,address}) => ({type,name,address})),[
    {type:'flash-update',name:'ethermesh_duo/firmware.bin',address:0x10000},
    {type:'flash-wipe',name:'ethermesh_duo/firmware.factory.bin',address:0},
  ]);
  for(const file of version.files) assert.match(catalog.firmwareUrl(loaded,file,version),/\/v1\.5\.0\/firmware\/ethermesh_duo\//);
  assert.match(catalog.renderNotice(loaded,device,firmware),/erases settings/);
  assert.deepEqual(loaded.device.toSorted(catalog.compareDevices).slice(0,2).map(d => d.name),
    ['EtherMesh-1W','Photon-1W XAIO ESP32 C6']);
  assert.ok(loaded.device.find(d => d.name==='EtherMesh-1W').firmware[0].version['v1.4.2']);
});

test('catalogue upgrade refreshes an older cached list instead of hiding Duo',async t => {
  const oldKey=`firmware-releases:${baseline.firmwareReleases.api}`;
  globalThis.localStorage={getItem:key => key===oldKey
    ?JSON.stringify({fetchedAt:Date.now(),releases:[{tag_name:'v1.4.2'}]})
    :null,setItem() {}};
  let releaseFetches=0;
  t.mock.method(globalThis,'fetch',async url => {
    if(url==='/config.json') return new Response(JSON.stringify(baseline));
    releaseFetches++;
    return new Response(JSON.stringify([{tag_name:'v1.5.0'}]));
  });
  const loaded=await catalog.loadCatalog();
  assert.equal(releaseFetches,1,'an earlier catalogue cache must not conceal the new released board');
  assert.ok(loaded.device.some(d => d.name==='EtherMesh-Duo'));
});

for(const source of ['feed','cache','fallback']) for(const eligible of [false,true]) {
  test(`Duo ${source} ${eligible?'offers v1.5.0':'does not offer older or non-release firmware'}`,async t => {
    t.mock.method(console,'warn',() => {});
    const input=structuredClone(baseline);
    const tags=['v1.4.2','v1.5.0-rc1','main','dev'];
    if(eligible) tags.push('v1.5.0');
    input.firmwareReleases.fallbackTags=tags;
    const releases=tags.map(tag_name => ({tag_name}));
    const storage=new Map();
    if(source==='cache') storage.set(`firmware-releases-v2:${input.firmwareReleases.api}`,
      JSON.stringify({fetchedAt:Date.now(),releases}));
    globalThis.localStorage={getItem:key => storage.get(key)??null,setItem:(key,value) => storage.set(key,value)};
    t.mock.method(globalThis,'fetch',async url => {
      if(url==='/config.json') return new Response(JSON.stringify(input));
      assert.notEqual(source,'cache','fresh release cache avoids a network request');
      return source==='fallback'?new Response('unavailable',{status:502}):new Response(JSON.stringify(releases));
    });
    const loaded=await catalog.loadCatalog();
    const duo=loaded.device.find(d => d.name==='EtherMesh-Duo');
    assert.equal(Boolean(duo),eligible);
    if(duo) assert.deepEqual(Object.keys(duo.firmware[0].version),['v1.5.0']);
    assert.ok(loaded.device.find(d => d.name==='EtherMesh-1W').firmware[0].version['v1.4.2']);
  });
}
