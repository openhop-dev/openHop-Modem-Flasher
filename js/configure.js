// v1.6.0 BOARD.fw_suffix values are not the release directory names.
// GET_WIFI also answers on Ethernet-only hardware; it is not a capability bit.
const targets = new Map([
  ['esp32_p4_nano','esp32_p4'], ['esp32_p4_nano_v3','esp32_p4'],
  ['heltec_v3','heltec'], ['heltec_v4','heltec-v4'], ['heltec_v42','heltec-v42'],
  ['heltec_v43','heltec-v43'], ['heltec_tracker_v2','heltec_tracker_v2'],
  ['ikoka_stick','ikoka'], ['lilygo_t3s3','lilygo_t3s3'], ['lilygo_tbeam_1w','lilygo_tbeam_1w'],
  ['lilygo_tbeam_s3_supreme','lilygo-tbeam-s3-supreme'], ['photon_1w_xiao_esp32c6','photon_1w_xiao_esp32c6'],
  ['rak3112_wismesh','rak3112'], ['station_g2','station_g2'], ['station_g3','station_g3'],
  ['xiao_wio_sx1262','xiao_wio'],
]);
export const wifiTarget = environment => targets.get(environment) ?? null;
const supported = new Set(targets.values());
const initial = () => ({step:'',busy:false,error:'',version:'',board:'',status:null,url:'',consent:false,
  showToken:false, tokenNote:'',
  form:{ssid:'',password:'',token:'',hostname:'',port:5055,dhcp:true,ip:'',gateway:'',subnet:'255.255.255.0',dns1:'',dns2:''}});

function stationUrl(status, ssid) {
  if(status.mode !== 2 || status.ssid !== ssid || ssid === 'ethernet') return '';
  const parts = status.ip.split('.');
  if(parts.length !== 4 || parts.some(n => !/^\d{1,3}$/.test(n) || Number(n)>255)) return '';
  const [first] = parts.map(Number);
  if(!first || first === 127 || first >= 224) return '';
  return `http://${parts.map(Number).join('.')}/`;
}

export function createConfigurator({serial, open, validate, reactive, names = new Map(), wait = ms => new Promise(r=>setTimeout(r,ms))}) {
  const state = reactive(initial());
  // Keep Web Serial handles outside Vue's reactive proxies.
  let client, port, expected;
  async function release() {
    const current = client;
    client = null;
    try { await current?.close(); } catch { /* reset may have removed the port */ }
  }
  async function connect() {
    if(state.busy || state.step !== 'connect') return;
    state.busy = true;
    state.error = '';
    try {
      port = await serial.requestPort({});
      client = await open(port);
      const version = await client.version();
      const suffix = /^v\d+\.\d+\.\d+-(.+)$/.exec(version)?.[1];
      if(!supported.has(suffix) || (expected && suffix !== expected)) {
        state.error = supported.has(suffix) ? 'This is not the model you just flashed. Select the matching modem.' :
          'Wi-Fi setup is not available for this firmware or board.';
        await release();
        return;
      }
      const status = await client.status(true);
      state.form.dhcp = true;
      state.consent = false;
      expected = suffix;
      state.version = version;
      state.board = names.get(suffix) || suffix;
      state.status = status;
      state.form.port = status.port;
      state.form.hostname = status.hostname;
      state.form.ssid = [1,2].includes(status.mode) && !['ethernet','---'].includes(status.ssid) ? status.ssid : '';
      state.step = 'edit';
    } catch(e) {
      await release();
      state.error = e.name === 'NotFoundError' ? 'No port selected.' :
        'Could not read the modem. Close other serial tools, press RESET, wait for boot and reconnect.';
    } finally { state.busy = false; }
  }
  function start(target = null) {
    if(state.step) return;
    expected = target;
    state.step = 'connect';
    return connect();
  }
  async function verify(choose) {
    state.error = '';
    try {
      if(choose) port = await serial.requestPort({});
      client = await open(port);
      if(await client.version() !== state.version) {
        state.error = 'Select the same modem and firmware you configured.';
        return;
      }
      for(let attempt=0;attempt<16;attempt++) {
        const status = await client.status();
        state.status = status;
        const url = stationUrl(status,state.form.ssid);
        if(url && status.port === state.form.port && (state.form.dhcp || status.ip === state.form.ip)) {
          state.url = url;
          state.step = 'done';
          return;
        }
        if(status.ssid === 'ethernet' || (status.mode === 2 && status.ssid !== state.form.ssid)) break;
        if(attempt < 15) await wait(2000);
      }
      state.error = 'Could not confirm the requested Wi-Fi connection. Check the network and password. On P4 Nano, unplug Ethernet before booting for Wi-Fi.';
    } catch {
      state.error = 'The USB port changed or the modem is still starting. Wait for boot, then select the modem again.';
    } finally { await release(); }
  }
  async function reconnect() {
    if(state.busy || state.step !== 'verify') return;
    state.busy = true;
    try { await verify(true); } finally { state.busy = false; }
  }
  async function save() {
    if(state.busy || state.step !== 'edit' || !client || !state.consent) return;
    const settings = {...state.form};
    if(!settings.dhcp && !state.status?.staticSupported) {
      state.error = 'This modem firmware only supports DHCP over USB.';
      return;
    }
    try { validate(settings); } catch (error) {
      state.error = error.message;
      return;
    }
    state.busy = true;
    state.error = '';
    state.step = 'saving';
    state.form.password = state.form.token = '';
    state.showToken = false;
    state.tokenNote = '';
    state.consent = false;
    try {
      // The pending WIFI_STATUS is not evidence of a successful association.
      try { await client.save(settings); }
      catch {
        state.error = 'No confirmed save. Check status before trying again; the modem may already be rebooting.';
        return;
      } finally {
        settings.password = settings.token = '';
        await release();
        state.step = 'verify';
        state.status = null;
      }
      await wait(5000);
      await verify(false);
    } finally { state.busy = false; }
  }
  async function finish() {
    if(state.busy) return;
    state.busy = true;
    state.form.password = state.form.token = '';
    await release();
    port = expected = null;
    Object.assign(state,initial());
  }
  function editAgain() {
    if(state.busy || state.step !== 'verify') return;
    state.step = 'connect';
    return connect();
  }
  function generateToken() {
    if(state.busy || state.step !== 'edit') return;
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    state.form.token = Array.from(bytes, b => b.toString(16).padStart(2,'0')).join('');
    state.consent = false;
    state.tokenNote = 'Copy this token before saving. The modem cannot show it again.';
  }
  async function copyToken() {
    if(!state.form.token || state.step !== 'edit') return;
    try {
      await navigator.clipboard.writeText(state.form.token);
      state.tokenNote = 'Token copied. Store it securely for your repeater.';
    } catch { state.tokenNote = 'Use Show and copy the token manually.'; }
  }
  return {state,start,connect,save,reconnect,editAgain,finish,generateToken,copyToken};
}
