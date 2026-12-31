// openHop Modem v1.6.0: protocol.h and main.cpp (parseSetWifi/buildWifiStatusPayload).
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { ignoreBOM: true });

function field(name, value, max) {
    if (typeof value !== 'string' || value.includes('\0') || /[\uD800-\uDFFF]/u.test(value))
        throw new Error(`Invalid ${name}.`);
    const bytes = encoder.encode(value);
    if (bytes.length > max) throw new Error(`${name} exceeds ${max} UTF-8 bytes.`);
    return [bytes.length, ...bytes];
}

// Opt-in GET_WIFI extension. Legacy firmware ignores its payload and returns
// ordinary status. Static writes have a separate opcode; never fall back to DHCP.
const capability = encoder.encode('OHI1');
function ipv4(name, value, mask = false) {
    const parts = String(value).split('.');
    if (parts.length !== 4 || parts.some(p => !/^(0|[1-9]\d{0,2})$/.test(p) || +p > 255))
        throw new Error(`Enter a valid IPv4 ${name}.`);
    const bytes = parts.map(Number);
    if (!mask && (!bytes[0] || bytes[0] === 127 || bytes[0] >= 224))
        throw new Error(`Use a unicast IPv4 ${name}.`);
    return bytes;
}
function networkBytes({ip, gateway, subnet, dns1, dns2}) {
    const address = ipv4('address', ip), router = ipv4('gateway', gateway);
    const mask = ipv4('subnet mask', subnet, true);
    const number = bytes => bytes.reduce((n,b) => n * 256 + b, 0);
    const host = ~number(mask) >>> 0;
    if (host < 3 || host > 0x7fffffff || (host & (host + 1)) !== 0)
        throw new Error('Enter a contiguous subnet mask (/1 to /30).');
    const a = number(address), g = number(router);
    if (a === g || ((a ^ g) & ~host) || [a,g].some(n => !(n & host) || (n & host) === host))
        throw new Error('IP address and gateway must be distinct usable hosts on the same subnet.');
    return [...address, ...router, ...mask, ...ipv4('primary DNS address', dns1),
        ...(dns2 ? ipv4('secondary DNS address', dns2) : [0,0,0,0])];
}

export function encodeSettings(settings) {
    const { ssid, password, port, token, hostname, dhcp = true } = settings;
    if (typeof dhcp !== 'boolean') throw new Error('Choose DHCP or a manual address.');
    if (!ssid) throw new Error('SSID is required.');
    if (!Number.isInteger(port) || port < 1 || port > 65535 || port === 80)
        throw new Error('TCP port must be 1–65535 excluding 80.');
    return Uint8Array.of(...field('SSID', ssid, 32), ...field('password', password, 64),
        port & 255, port >> 8, ...field('token', token, 64),
        ...(hostname === undefined && dhcp ? [] : field('hostname', hostname === undefined ? '' : hostname, 32)),
        ...(dhcp ? [] : networkBytes(settings)));
}

function crc16(bytes) {
    let crc = 0xffff;
    for (const byte of bytes) {
        crc ^= byte << 8;
        for (let i = 0; i < 8; i++)
            crc = ((crc << 1) ^ (crc & 0x8000 ? 0x1021 : 0)) & 0xffff;
    }
    return crc;
}

function frame(command, payload = []) {
    const body = Uint8Array.of(command, payload.length, payload.length >> 8, ...payload);
    const crc = crc16(body);
    return Uint8Array.of(0xaa, ...body, crc, crc >> 8);
}

function word(bytes, i) {
    return bytes[i] | (bytes[i + 1] << 8);
}

async function response(reader, expected) {
    let pending = new Uint8Array();
    while (true) {
        const { done, value } = await reader.read();
        if (done) throw new Error('Modem disconnected.');
        const bytes = new Uint8Array(pending.length + value.length);
        bytes.set(pending);
        bytes.set(value, pending.length);
        // A damaged length must not hide a later complete frame. Retain at
        // most one frame's worth of incomplete candidates across reads.
        let keep = bytes.length;
        for (let i = 0; i < bytes.length; i++) {
            if (bytes[i] !== 0xaa) continue;
            const length = word(bytes, i + 2);
            if (length > 261) continue;
            const end = i + 4 + length;
            if (end + 2 > bytes.length) {
                keep = Math.min(keep, i);
                continue;
            }
            if (crc16(bytes.subarray(i + 1, end)) !== word(bytes, end)) continue;
            const command = bytes[i + 1];
            if (command === 0xfe) throw new Error('Modem rejected the command.');
            if (command === expected) return bytes.slice(i + 4, end);
            i = end + 1; // Skip unsolicited frames, including CMD_LOG_MSG.
            keep = bytes.length;
        }
        pending = bytes.slice(keep);
    }
}

function wifiStatus(bytes) {
    const host = 8 + bytes[7];
    const end = host + 1 + bytes[host];
    const extended = bytes.length === end + capability.length && capability.every((b,i) => bytes[end+i] === b);
    if (extended) bytes = bytes.subarray(0,end);
    if (bytes.length < 9 || bytes[0] > 3 || bytes[7] > 32 || bytes[host] > 32 ||
        host + 1 + bytes[host] !== bytes.length) throw new Error('Invalid modem Wi-Fi status.');
    return {
        ...(extended ? {staticSupported:true} : {}),
        mode: bytes[0], ip: bytes.subarray(1, 5).join('.'), port: word(bytes, 5),
        ssid: decoder.decode(bytes.subarray(8, host)), hostname: decoder.decode(bytes.subarray(host + 1)),
    };
}

function bounded(operation, ms) {
    let timer;
    const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('Modem USB operation timed out.')), ms);
    });
    return Promise.race([operation, timeout]).finally(() => clearTimeout(timer));
}

export async function openModem(port) {
    let reader, writer, closing, busy = false, staticAllowed = false;
    async function cleanup() {
        // Cancellation may fail after the device reboots. Always release both locks.
        const cancel = async () => reader?.cancel();
        const abort = async () => writer?.abort();
        await bounded(Promise.allSettled([cancel(), abort()]), 500).catch(() => {});
        reader?.releaseLock();
        writer?.releaseLock();
        await bounded(port.close(), 1000);
    }
    function close() {
        return closing ??= cleanup();
    }

    const opening = Promise.resolve(port.open({ baudRate: 921600 }));
    try {
        await bounded(opening, 5000);
    } catch (error) {
        // Web Serial cannot cancel an in-flight open.
        opening.then(close).catch(() => {});
        throw error;
    }
    try {
        reader = port.readable.getReader();
        writer = port.writable.getWriter();
    } catch (error) {
        await close().catch(() => {});
        throw error;
    }

    async function request(command, expected, decode, payload) {
        if (closing) throw new Error('Modem closed.');
        if (busy) throw new Error('Modem busy.');
        busy = true;
        try {
            const exchange = async () => {
                await writer.write(frame(command, payload));
                return decode(await response(reader, expected));
            };
            return await bounded(exchange(), 3500);
        } catch (error) {
            // No transaction IDs: never reuse a session after an ambiguous reply.
            await close().catch(() => {});
            throw error;
        } finally {
            busy = false;
        }
    }

    return {
        version: () => request(0x70, 0x71, bytes => {
            const version = decoder.decode(bytes);
            if (!/^[\x20-\x7e]+$/.test(version)) throw new Error('Invalid modem version.');
            return version;
        }),
        async status(probe = false) {
            const status = await request(0x61, 0x62, wifiStatus, probe ? capability : []);
            if (probe) staticAllowed = status.staticSupported === true;
            return status;
        },
        // The pre-reboot reply is pending status, not confirmation of connectivity.
        async save(settings) {
            const manual = settings.dhcp === false;
            if (manual && !staticAllowed) throw new Error('Static USB setup not supported.');
            return request(manual ? 0x63 : 0x41, 0x62, wifiStatus, encodeSettings(settings));
        },
        close,
    };
}
