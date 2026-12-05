// IndexedDB 저장소 (참이의 하루와 같은 주소에서 돌기 때문에 이름을 따로 씀)
// posts: 사진 기록(사진 Blob 포함) / words: 오늘의 한마디 / events: 생일·기념일·일정 / questions: 가족이 정한 질문
// polls: 투표 / votes: 한 사람의 한 표
const DB = (() => {
  const NAME = 'family-diary';
  const VERSION = 3;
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
        if (!db.objectStoreNames.contains('words')) {
          const s = db.createObjectStore('words', { keyPath: 'id' });
          s.createIndex('date', 'date');
        }
        if (!db.objectStoreNames.contains('events')) db.createObjectStore('events', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('questions')) db.createObjectStore('questions', { keyPath: 'id' });
        for (const n of ['polls', 'votes']) if (!db.objectStoreNames.contains(n)) db.createObjectStore(n, { keyPath: 'id' });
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

  return { ...api('posts'), words: api('words'), events: api('events'), questions: api('questions'), polls: api('polls'), votes: api('votes') };
})();
