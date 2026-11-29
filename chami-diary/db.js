// IndexedDB 저장소: 게시물(사진 Blob 포함)을 기기에 저장
const DB = (() => {
  const NAME = 'chami-diary';
  const VERSION = 1;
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
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return dbp;
  }

  function tx(mode, fn) {
    return open().then(db => new Promise((resolve, reject) => {
      const t = db.transaction('posts', mode);
      const store = t.objectStore('posts');
      let result;
      Promise.resolve(fn(store)).then(r => { result = r; });
      t.oncomplete = () => resolve(result);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error);
    }));
  }

  const req2p = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

  return {
    all: () => tx('readonly', s => req2p(s.getAll())),
    put: post => tx('readwrite', s => req2p(s.put(post))),
    remove: id => tx('readwrite', s => req2p(s.delete(id))),
    clear: () => tx('readwrite', s => req2p(s.clear())),
  };
})();
