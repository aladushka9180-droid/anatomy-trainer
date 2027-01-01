(function (root) {
  'use strict';

  const DATABASE = 'minuta-reliability-v1';
  const STORE = 'snapshots';
  const VERSION = 1;

  function openDatabase() {
    return new Promise((resolve, reject) => {
      if (!('indexedDB' in root)) {
        reject(new Error('indexeddb_unavailable'));
        return;
      }
      const request = indexedDB.open(DATABASE, VERSION);
      request.onupgradeneeded = () => {
        const database = request.result;
        if (!database.objectStoreNames.contains(STORE)) database.createObjectStore(STORE);
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error('indexeddb_open_failed'));
    });
  }

  async function withStore(mode, action) {
    const database = await openDatabase();
    try {
      return await new Promise((resolve, reject) => {
        const transaction = database.transaction(STORE, mode);
        const store = transaction.objectStore(STORE);
        let result;
        transaction.oncomplete = () => resolve(result);
        transaction.onerror = () => reject(transaction.error || new Error('indexeddb_transaction_failed'));
        transaction.onabort = () => reject(transaction.error || new Error('indexeddb_transaction_aborted'));
        result = action(store);
      });
    } finally {
      database.close();
    }
  }

  async function put(key, data) {
    const value = { savedAt: new Date().toISOString(), data };
    await withStore('readwrite', store => store.put(value, key));
    return value;
  }


 // Apply only this tab's edits. A competing edit to the same row cancels the write.
 async function changeQueue(key, base, next) {
  const index = rows => new Map(rows.map(row => [row.id,row]));
  const same = (a,b) => JSON.stringify(a) === JSON.stringify(b);
  let saved=false;
  await withStore('readwrite', store => {
   const read = store.get(key);
   read.onsuccess = () => {
    const rows = read.result ? read.result.data : [];
    if (!Array.isArray(rows) || rows.some(row=>!row?.id)) return;
    const live=index(rows), after=index(next), before=index(base);
    if(live.size!==rows.length)return;
    for (const [id,old] of before) {
     if (same(old,after.get(id))) continue;
     if (!same(old,live.get(id))) return;
     if (!after.has(id)) live.delete(id);
     else live.set(id,after.get(id));
    }
    for (const [id,row] of after) if (!before.has(id)) {
     if (live.has(id)) return;
     live.set(id,row);
    }
    const data=[...live.values()];
    store.put({savedAt:new Date().toISOString(),data},key);
    const check=store.get(key);
    check.onsuccess=()=>{saved=same(check.result?.data,data);if(!saved) store.transaction.abort()};
   };
  });
  return saved;
 }

  async function get(key) {
    const database = await openDatabase();
    try {
      return await new Promise((resolve, reject) => {
        const transaction = database.transaction(STORE, 'readonly');
        const request = transaction.objectStore(STORE).get(key);
        request.onsuccess = () => resolve(request.result || null);
        request.onerror = () => reject(request.error || new Error('indexeddb_read_failed'));
      });
    } finally {
      database.close();
    }
  }

  async function removePrefix(prefix) {
    const database = await openDatabase();
    try {
      await new Promise((resolve, reject) => {
        const transaction = database.transaction(STORE, 'readwrite');
        const request = transaction.objectStore(STORE).openCursor();
        request.onsuccess = () => {
          const cursor = request.result;
          if (!cursor) return;
          if (String(cursor.key).startsWith(prefix)) cursor.delete();
          cursor.continue();
        };
        transaction.oncomplete = resolve;
        transaction.onerror = () => reject(transaction.error || new Error('indexeddb_delete_failed'));
      });
    } finally {
      database.close();
    }
  }

  async function remove(key) {
    await withStore('readwrite', store => store.delete(key));
  }

  async function removeExpired(prefix, maxAgeMs) {
    const database = await openDatabase();
    try {
      await new Promise((resolve, reject) => {
        const transaction = database.transaction(STORE, 'readwrite');
        const request = transaction.objectStore(STORE).openCursor();
        request.onsuccess = () => {
          const cursor = request.result;
          if (!cursor) return;
          const savedAt = new Date(cursor.value?.savedAt).getTime();
          if (String(cursor.key).startsWith(prefix) && (!Number.isFinite(savedAt) || Date.now() - savedAt > maxAgeMs)) cursor.delete();
          cursor.continue();
        };
        transaction.oncomplete = resolve;
        transaction.onerror = () => reject(transaction.error || new Error('indexeddb_cleanup_failed'));
      });
    } finally {
      database.close();
    }
  }

  async function removeMatching(prefix, suffix) {
    const database = await openDatabase();
    try {
      await new Promise((resolve, reject) => {
        const transaction = database.transaction(STORE, 'readwrite');
        const request = transaction.objectStore(STORE).openCursor();
        request.onsuccess = () => {
          const cursor = request.result;
          if (!cursor) return;
          const key = String(cursor.key);
          if (key.startsWith(prefix) && key.endsWith(suffix)) cursor.delete();
          cursor.continue();
        };
        transaction.oncomplete = resolve;
        transaction.onerror = () => reject(transaction.error || new Error('indexeddb_migration_failed'));
      });
    } finally {
      database.close();
    }
  }

  function savedAtLabel(value) {
    if (!value) return 'время неизвестно';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return 'время неизвестно';
    return date.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  }

  try { localStorage.removeItem('minuta-last-booking-url'); } catch {}
  // Confirm one immutable account-wide snapshot. Delete only if it still matches inside this transaction.
  function reviewQueues(user,expected,valid) {
    return withStore(expected?'readwrite':'readonly',store=>{
      const items=[],request=store.openCursor();
      request.onsuccess=()=>{
        const c=request.result;
        if(c){
          const key=String(c.key);
          if(key==='minuta-offline-bookings-v1:'+user || key.startsWith('provider-offline-edits-v1:'+user+':')){
            if(!Array.isArray(c.value?.data))return store.transaction.abort();
            items.push([key,c.value]);
          }
          c.continue();
        }else if(expected){
          if(!valid() || JSON.stringify(items)!==JSON.stringify(expected))return store.transaction.abort();
          for(const [key] of items)store.delete(key);
        }
      };
      return items;
    });
  }
  root.MinutaReliability = { reviewQueues, get, put, changeQueue, remove, removePrefix, removeExpired, removeMatching, savedAtLabel };
})(typeof window==='undefined'?globalThis:window);
