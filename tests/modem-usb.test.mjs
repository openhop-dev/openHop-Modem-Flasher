import test from 'node:test';
import assert from 'node:assert/strict';
import * as usb from '../js/modem-usb.js';

const settings = { ssid: 'é', password: 'p', port: 5055, token: 't', hostname: 'hop' };

test('parseSetWifi layout uses UTF-8 lengths and little-endian port', () => {
    assert.deepEqual(usb.encodeSettings(settings), Uint8Array.of(2,195,169,1,112,191,19,1,116,3,104,111,112));
    for (const port of [0, 80, -1, 65536, 1.5, '5055'])
        assert.throws(() => usb.encodeSettings({ ...settings, port }));
    for (const [key, max] of Object.entries({ ssid: 32, password: 64, token: 64, hostname: 32 })) {
        usb.encodeSettings({ ...settings, [key]: 'x'.repeat(max) });
        for (const value of ['é'.repeat(max / 2) + 'x', 'x\0y', null])
            assert.throws(() => usb.encodeSettings({ ...settings, [key]: value }));
    }
    assert.throws(() => usb.encodeSettings({ ...settings, ssid: '' }));
    assert.deepEqual(usb.encodeSettings({ ssid: 'a', password: '', token: '', port: 65535 }),
        Uint8Array.of(1,97,0,255,255,0));
});
// Fixed v1.6.0 vectors, CRC independently computed with binascii.crc_hqx(data, 0xffff).
const version = 'aa710b0076312e362e302d746573746d3d';
const status = 'aa620e0002c0a80102bf1302c3a903686f7053cb';
const expected = { mode: 2, ip: '192.168.1.2', port: 5055, ssid: 'é', hostname: 'hop' };

function serial(reply) {
    let input;
    const port = {
        writes: [], closes: 0,
        async open(options) { this.options = options; },
        readable: new ReadableStream({ start(controller) { input = controller; } }),
        writable: new WritableStream({ write: bytes => {
            port.writes.push(Buffer.from(bytes).toString('hex'));
            return reply(input, bytes[1]);
        } }),
        async close() { this.closes++; },
    };
    return port;
}

function released(port) {
    assert.equal(port.readable.locked, false);
    assert.equal(port.writable.locked, false);
    assert.equal(port.closes, 1);
}

test('ignores boot noise, bad lengths, logs and CRC failures across fragmented reads', async () => {
    const port = serial((input, cmd) => {
        const noise = '626f6f740aaa71ffffaa8003006c6f67bddd' + status.slice(0, -2) + '00';
        for (const byte of Buffer.from(noise + (cmd === 0x70 ? version : status), 'hex'))
            input.enqueue(Uint8Array.of(byte));
    });
    const modem = await usb.openModem(port);
    assert.equal(port.options.baudRate, 921600);
    assert.equal(await modem.version(), 'v1.6.0-test');
    assert.deepEqual(await modem.status(), expected);
    assert.deepEqual(await modem.save(settings), expected);
    assert.deepEqual(port.writes, ['aa7000009414', 'aa610000c760', 'aa410d0002c3a90170bf13017403686f70efa9']);
    await Promise.all([modem.close(), modem.close()]);
    released(port);
});

for (const [name, response] of Object.entries({ error: 'aafe01000aad2f', truncated: 'aa620800000000000000000058d0', corrupt: status.slice(0, -2) + '00' })) {
    test(`save fails closed without replay on ${name}`, async () => {
        const port = serial(input => { input.enqueue(Buffer.from(response, 'hex')); input.close(); });
        const modem = await usb.openModem(port);
        await assert.rejects(modem.save(settings));
        await modem.close();
        assert.equal(port.writes.length, 1);
        released(port);
    });
}

test('silent save times out, releases locks and rejects overlapping commands', async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const port = serial(() => {});
    const modem = await usb.openModem(port);
    const pending = assert.rejects(modem.save(settings), /timed out/i);
    await assert.rejects(modem.status(), /busy/i);
    t.mock.timers.tick(10000);
    await pending;
    assert.equal(port.writes.length, 1);
    released(port);
});

const manual = {...settings,dhcp:false,ip:'192.168.1.33',gateway:'192.168.1.1',subnet:'255.255.255.0',dns1:'192.168.1.1',dns2:''};
test('static provisioning requires positive capability and never sends legacy SET_WIFI',async()=>{
    for (const capable of [false,true]) {
        const port=serial((input,cmd)=>input.enqueue(Buffer.from(capable && cmd===0x61 ? 'aa62120002c0a80102bf1302c3a903686f704f4849315b35' : status,'hex')));
        const client=await usb.openModem(port);
        assert.equal(Boolean((await client.status(true)).staticSupported),capable);
        assert.deepEqual(port.writes,['aa6104004f4849314c63']);
        if(capable) {
            await client.save(manual);
            assert.equal(port.writes[1],'aa63210002c3a90170bf13017403686f70c0a80121c0a80101ffffff00c0a80101000000008943');
        } else {
            await assert.rejects(client.save(manual));
            assert.equal(port.writes.length,1);
        }
        await client.close();
    }
});
test('manual network validation; DHCP ignores stale fields',()=>{
    assert.deepEqual(usb.encodeSettings({...manual,dhcp:true}),usb.encodeSettings(settings));
    for(const invalid of [{ip:'192.168.1.0'},{ip:'192.168.1.255'},{gateway:manual.ip},{gateway:'10.0.0.1'},
        {subnet:'255.0.255.0'},{subnet:'255.255.255.254'},{dns1:''},{dns2:'999.1.1.1'},{dns1:'224.0.0.1'}])
        assert.throws(()=>usb.encodeSettings({...manual,...invalid}));
});
