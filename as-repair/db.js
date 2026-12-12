// IndexedDB 저장소: 서버 기록의 사본 (인터넷이 끊겨도 보고 쓸 수 있게)
// items: 입고된 제품 한 건 = 수리 기록 한 건
// batches: 엑셀 한 번 불러온 묶음
// photos: 수리 사진 (Blob)
const DB = (() => {
  const NAME = 'as-repair';
  const VERSION = 2;
  let dbp = null;

  function open() {
    if (dbp) return dbp;
    dbp = new Promise((resolve, reject) => {
      const req = indexedDB.open(NAME, VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('items')) {
          const s = db.createObjectStore('items', { keyPath: 'id' });
          s.createIndex('batchId', 'batchId');
        }
        if (!db.objectStoreNames.contains('batches')) db.createObjectStore('batches', { keyPath: 'id' });
        // 아직 서버에 못 보낸 것 (인터넷이 끊겼을 때)
        if (!db.objectStoreNames.contains('outbox')) db.createObjectStore('outbox', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('photos')) {
          const s = db.createObjectStore('photos', { keyPath: 'id' });
          s.createIndex('itemId', 'itemId');
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return dbp;
  }

  function tx(storeName, mode, fn) {
    return open().then(db => new Promise((resolve, reject) => {
      const t = db.transaction(storeName, mode);
      const store = t.objectStore(storeName);
      let result;
      Promise.resolve(fn(store)).then(r => { result = r; });
      t.oncomplete = () => resolve(result);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error);
    }));
  }

  const req2p = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const api = name => ({
    all: () => tx(name, 'readonly', s => req2p(s.getAll())),
    get: id => tx(name, 'readonly', s => req2p(s.get(id))),
    put: item => tx(name, 'readwrite', s => req2p(s.put(item))),
    putMany: list => tx(name, 'readwrite', s => Promise.all(list.map(x => req2p(s.put(x))))),
    remove: id => tx(name, 'readwrite', s => req2p(s.delete(id))),
    removeMany: ids => tx(name, 'readwrite', s => Promise.all(ids.map(id => req2p(s.delete(id))))),
    clear: () => tx(name, 'readwrite', s => req2p(s.clear())),
  });

  // 저장 공간이 부족할 때 브라우저가 지우지 않도록 요청
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

  return { items: api('items'), batches: api('batches'), photos: api('photos'), outbox: api('outbox') };
})();
