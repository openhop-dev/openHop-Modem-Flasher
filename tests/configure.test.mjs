import test from 'node:test';
import assert from 'node:assert/strict';
import {createConfigurator, wifiTarget} from '../js/configure.js';

function fixture() {
  const calls = [];
  const device = {version:'v1.6.0-heltec-v42',status:{mode:3,ssid:'setup',hostname:'node',ip:'192.168.4.1',port:5055}};
  const api = {requestPort() {calls.push('choose'); return {};}};
  const client = {
    async version() {return device.version;}, async status() {return device.status;},
    async save() {calls.push('save');return device.status;}, async close(){calls.push('close');},
  };
  const ui = createConfigurator({serial:api,open:async()=>client, validate:()=>{},wait:async()=>{},reactive:x=>x});
  return {ui,s:ui.state,device,calls,client,api};
}

test('post-flash targets exclude Ethernet and Nordic; chooser runs before first await',async()=>{
  assert.equal(wifiTarget('ethermesh_1w'),null);
  assert.equal(wifiTarget('ethermesh_duo'),null);
  assert.equal(wifiTarget('rak3401'),null);
  const {ui,s,calls}=fixture();
  const pending=ui.start(wifiTarget('heltec_v42'));
  assert.deepEqual(calls,['choose']);
  await ui.connect(); await pending;
  assert.equal(s.step,'edit'); assert.equal(s.form.ssid,'');
  await ui.finish(); assert.deepEqual(calls,['choose','close']);
});

test('unsupported and mismatched devices do not get a credential form',async()=>{
  for(const version of ['v1.6.0-ethermesh_duo','v1.6.0-heltec-v43','bad']) {
    const {ui,s,device,calls}=fixture(); device.version=version;
    await ui.start(wifiTarget('heltec_v42')); assert.equal(s.step,'connect');
    assert.ok(s.error); assert.deepEqual(calls,['choose','close']);
  }
});

test('save once, clear secrets, ignore pending ACK and verify matching station IP after reboot',async()=>{
  const {ui,s,device,calls}=fixture(); await ui.start();
  Object.assign(s.form,{ssid:'Home',password:'password',token:'test'});
  await ui.save(); assert.ok(!calls.includes('save'));
  s.consent=true;
  const pending=ui.save(); await ui.save(); await pending;
  assert.equal(s.step,'verify'); assert.equal(s.form.password,''); assert.equal(s.form.token,'');
  Object.assign(device.status,{mode:2,ip:'10.0.0.5',ssid:'ethernet'});
  await ui.reconnect(); assert.equal(s.step,'verify');
  device.status.ssid='Home'; await ui.reconnect(); assert.equal(s.step,'done');
  assert.equal(s.url,'http://10.0.0.5/'); assert.equal(calls.filter(c=>c==='save').length,1);
});

test('cancel chooser and recover from lost acknowledgement without replaying credentials',async()=>{
  const {ui,s,api,client,calls}=fixture();
  api.requestPort=()=>{throw new DOMException('cancel','NotFoundError');};
  await ui.start(); assert.equal(s.busy,false); assert.equal(s.step,'connect');
  api.requestPort=()=>({}); await ui.connect();
  client.save=async()=>{calls.push('save');throw Error('sensitive');};
  Object.assign(s.form,{ssid:'Home',password:'password'});s.consent=true;
  await ui.save(); assert.equal(s.step,'verify'); assert.doesNotMatch(s.error,/sensitive/);
  await ui.finish();assert.equal(s.step,'');assert.equal(s.form.password,'');
  assert.equal(calls.filter(c=>c==='save').length,1);
});

test('DHCP defaults on, generated tokens require renewed confirmation, unsupported static cannot write',async()=>{
  const {ui,s,calls}=fixture();await ui.start();assert.equal(s.form.dhcp,true);
  s.consent=true;ui.generateToken();assert.match(s.form.token,/^[0-9a-f]{32}$/);assert.equal(s.consent,false);
  s.form.dhcp=false;s.consent=true;await ui.save();assert.equal(s.step,'edit');assert.ok(!calls.includes('save'));
  await ui.finish();assert.equal(s.form.dhcp,true);assert.equal(s.form.token,'');
});
test('manual IP requires matching reported address after reboot',async()=>{
  const {ui,s,device}=fixture();device.status.staticSupported=true;await ui.start();
  Object.assign(s.form,{dhcp:false,ssid:'Home',ip:'192.168.1.42'});s.consent=true;
  Object.assign(device.status,{mode:2,ip:'192.168.1.2',ssid:'Home'});await ui.save();assert.equal(s.step,'verify');
  device.status.ip=s.form.ip;await ui.reconnect();assert.equal(s.step,'done');assert.equal(s.url,'http://192.168.1.42/');
});
