import assert from 'node:assert/strict';
import test from 'node:test';
import { Dfu } from '../lib/dfu.js';

for (const failure of ['none', 'signal', 'close', 'both']) {
  test(`1200 baud touch drops DTR before close, including reset races (${failure})`, async t => {
    const events = [];
    t.mock.method(globalThis, 'setTimeout', (resolve, ms) => {
      events.push(ms);
      resolve();
    });
    await Dfu.forceDfuMode({
      async open(options) { events.push(options); },
      async setSignals(signals) {
        await Promise.resolve();
        events.push(signals);
        if (failure === 'signal' || failure === 'both') throw new Error('Disconnected');
      },
      async close() {
        await Promise.resolve();
        events.push('close');
        if (failure === 'close' || failure === 'both') throw new Error('Already closed');
      },
    });
    assert.deepEqual(events, [{ baudRate: 1200 }, { dataTerminalReady: false }, 100, 'close', 1500]);
  });
}

test('DFU touch propagates open errors without signalling or closing', async () => {
  const events = [];
  const error = new Error('Port busy');
  await assert.rejects(Dfu.forceDfuMode({
    async open() { throw error; },
    async setSignals() { events.push('signal'); },
    async close() { events.push('close'); },
  }), error);
  assert.deepEqual(events, []);
});
