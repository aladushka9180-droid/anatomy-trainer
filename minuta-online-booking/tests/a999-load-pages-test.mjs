// Synthetic provider paging. No SDK, network or database access.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const src = readFileSync(process.env.MINUTA_LOAD_SOURCE || new URL('../provider.js', import.meta.url), 'utf8');
const start = src.indexOf('async function queryAllProviderRows(');
const end = src.indexOf('function providerCoreReadFailure(', start);
assert.ok(start > 0 && end > start);
const id = i => String(i).padStart(8, '0');
function fixture(table, n, cap = 1000, damage = '') {
  const rows = Array.from({ length:n }, (_, i) => ({ id:id(i+1),
    booking_id:table === 'booking_session_items' ? id(1) : id(i+1),
    booking_date:'2026-01-01', booking_time:'09:00', created_at:'2026-01-01' }));
  const calls = [];
  const db = { from(name) {
    assert.equal(name, table);
    let cursor = 0, count;
    return {
      select(_, options) { count = options?.count; return this; },
      eq(k, v) { assert.deepEqual([k, v], ['performer_id', 'actor']); return this; },
      order() { return this; },
      gt(k, v) { assert.equal(k, 'id'); cursor = Number(v); return this; },
      async range(from, to) {
        const offset = cursor + from;
        calls.push([offset, count]);
        assert.ok(calls.length <= 15, 'bounded read');
        let data = rows.slice(offset, offset + Math.min(cap, to - from + 1));
        if (offset) {
          if (damage === 'repeat') data = [rows[offset-1]];
          if (damage === 'null') data = null;
          if (damage === 'missing') data = [];
          if (damage === 'overrun') data.push({id:id(n+1), booking_id:id(n+1)});
          if (damage === 'error') return {error:{code:'503'}};
        }
        return { data, count:count === 'exact' && damage !== 'no-count' ? n : null, error:null };
      }
    };
  }};
  const context = vm.createContext({ db, window:{MinutaProviderReadFetch:{isConnectionError:()=>false}} });
  vm.runInContext(src.slice(start, end), context);
  const read = () => table === 'bookings' ? context.queryAllProviderBookings('actor', 'id')
    : context.queryAllProviderRows(table, 'id,booking_id', 'actor', ['booking_id']);
  return { read, calls, context };
}
for (const table of ['bookings', 'booking_outcomes', 'booking_session_items']) {
  for (const [n,cap] of [[0,1000],[10,1000],[999,1000],[1000,1000],[1001,1000],[1001,250],[10000,1000]]) {
    test(table+' complete '+n+' cap '+cap, async () => {
      const {read,calls} = fixture(table,n,cap);
      const {data,error} = await read();
      assert.equal(error,null);
      assert.equal(data.length,n);
      assert.ok(data.every((row,i)=>row.id===id(i+1)));
      assert.equal(calls.length, Math.max(1,Math.ceil(n/cap)));
      assert.equal(calls[0][1], 'exact');
      assert.ok(calls.slice(1).every(([,count])=>!count));
    });
  }
  for (const kind of ['repeat','missing','null','overrun','no-count','error']) {
    test(table+' rejects '+kind,async()=>{
      const {read,context} = fixture(table,1001,1000,kind);
      const {error,data} = await read();
      assert.equal(data == null,true);
      assert.equal(error.code,kind === 'error' ? '503' : 'MINUTA_BOOKING_PAGE_INVALID');
      if (kind !== 'error') assert.equal(context.shouldTryCompatibleProviderRead(error),false);
    });
  }
}
