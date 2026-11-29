// IndexedDB 저장소
// posts: 사진 기록(사진 Blob 포함) / health: 몸무게·간식·건강 상태·접종 기록
const DB = (() => {
  const NAME = 'chami-diary';
  const VERSION = 2;
  let dbp = null;

  function open() {
    if (dbp) return dbp;
    dbp = new Promise((resolve, reject) => {
      const req = indexedDB.open(NAME, VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('posts')) {
          const s = db.createObjectStore('posts', { keyPath: 'id' });
          s.createIndex('date', 'date');
          s.createIndex('tags', 'tags', { multiEntry: true });
        }
        if (!db.objectStoreNames.contains('health')) {
          const s = db.createObjectStore('health', { keyPath: 'id' });
          s.createIndex('kind', 'kind');
          s.createIndex('date', 'date');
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
    put: item => tx(name, 'readwrite', s => req2p(s.put(item))),
    remove: id => tx(name, 'readwrite', s => req2p(s.delete(id))),
  });

  return { ...api('posts'), health: api('health') };
})();
