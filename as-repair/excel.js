// 엑셀 입고리스트 읽기 / 수리 결과 엑셀 만들기
// SheetJS(vendor/xlsx.full.min.js)는 처음 쓸 때만 불러옴
const Excel = (() => {
  let libP = null;
  function lib() {
    if (window.XLSX) return Promise.resolve(window.XLSX);
    return libP || (libP = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'vendor/xlsx.full.min.js';
      s.onload = () => resolve(window.XLSX);
      s.onerror = () => { libP = null; reject(new Error('엑셀 기능을 불러오지 못했어요. 인터넷 연결을 확인해 주세요.')); };
      document.head.appendChild(s);
    }));
  }

  // 머리글 이름으로 칸 찾기
  const KEYS = {
    name: ['고객명', '고객이름', '이름', '성명', '성함', '고객', '수령인', '의뢰인'],
    phone: ['연락처', '휴대폰', '핸드폰', '휴대전화', '전화번호', '전화', '연락', 'hp', 'tel', 'phone'],
    model: ['모델명', '모델', '제품명', '제품', '품명', '품목', 'model'],
    symptom: ['고장증상', '증상', '고장내용', '고장', '불량내용', '불량', '접수내용', '요청사항', '내용', '비고'],
  };
  const norm = s => String(s ?? '').replace(/\s+/g, '').toLowerCase();

  function guessMap(headers) {
    const map = {};
    const used = new Set();
    for (const field of Object.keys(KEYS)) {
      let best = -1, bestScore = 0;
      headers.forEach((h, i) => {
        if (used.has(i)) return;
        const n = norm(h);
        if (!n) return;
        KEYS[field].forEach((k, rank) => {
          const score = n === k ? 100 - rank : n.includes(k) ? 50 - rank : 0;
          if (score > bestScore) { bestScore = score; best = i; }
        });
      });
      map[field] = best;
      if (best >= 0) used.add(best);
    }
    return map;
  }

  // 위쪽 10줄 중 머리글처럼 보이는 줄 찾기
  function findHeaderRow(rows) {
    let bestRow = 0, bestHits = 0;
    rows.slice(0, 10).forEach((r, i) => {
      const m = guessMap(r.map(String));
      const hits = Object.values(m).filter(v => v >= 0).length;
      if (hits > bestHits) { bestHits = hits; bestRow = i; }
    });
    return bestRow;
  }

  async function readFile(file) {
    const X = await lib();
    const buf = await file.arrayBuffer();
    let wb;
    if (/\.csv$/i.test(file.name) || file.type === 'text/csv') {
      // 한국어 엑셀이 저장한 CSV는 EUC-KR인 경우가 많음
      let text;
      try { text = new TextDecoder('utf-8', { fatal: true }).decode(buf); }
      catch { text = new TextDecoder('euc-kr').decode(buf); }
      wb = X.read(text.replace(/^﻿/, ''), { type: 'string', raw: true });
    } else {
      wb = X.read(buf, { type: 'array', cellDates: true });
    }
    const sheets = wb.SheetNames.map(name => {
      const rows = X.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: false, defval: '', blankrows: false })
        .map(r => r.map(c => String(c ?? '').trim()));
      return { name, rows: rows.filter(r => r.some(c => c !== '')) };
    }).filter(s => s.rows.length);
    if (!sheets.length) throw new Error('파일에 내용이 없어요.');
    return sheets;
  }

  // 시트 하나를 머리글 + 데이터로
  function prepare(sheet) {
    const hr = findHeaderRow(sheet.rows);
    const width = Math.max(...sheet.rows.map(r => r.length));
    const headers = Array.from({ length: width }, (_, i) => sheet.rows[hr][i] || `${i + 1}번째 칸`);
    const data = sheet.rows.slice(hr + 1);
    return { headers, data, map: guessMap(headers) };
  }

  // 연락처에서 가운데 자리만 뽑기 (가운데 4자리만 남겨서 받는다고 가정)
  function phoneMiddle(raw) {
    const s = String(raw ?? '').trim();
    if (!s) return '';
    const parts = s.split(/[-.\s)]+/).filter(Boolean);
    if (parts.length === 3) {
      const d = parts[1].replace(/\D/g, '');
      if (d.length >= 3) return d;
    }
    const digits = s.replace(/\D/g, '');
    if (digits.length === 11 && /^01/.test(digits)) return digits.slice(3, 7);
    if (digits.length === 10 && /^01/.test(digits)) return digits.slice(3, 6);
    const run = s.match(/\d{4}/);
    if (run) return run[0];
    return digits;
  }

  function toItems(prep, map) {
    const out = [];
    const get = (r, i) => (i >= 0 ? String(r[i] ?? '').trim() : '');
    prep.data.forEach(r => {
      const name = get(r, map.name), model = get(r, map.model), symptom = get(r, map.symptom), phoneRaw = get(r, map.phone);
      if (!name && !model && !symptom) return;
      const extra = {};
      prep.headers.forEach((h, i) => {
        if (i === map.name || i === map.model || i === map.symptom || i === map.phone) return;
        const v = get(r, i);
        if (v) extra[h] = v;
      });
      out.push({ name, phone4: phoneMiddle(phoneRaw), model, symptom, extra });
    });
    return out;
  }

  async function exportRows(headers, rows, fileName, sheetName = '수리결과') {
    const X = await lib();
    const ws = X.utils.aoa_to_sheet([headers, ...rows]);
    ws['!cols'] = headers.map((h, i) => {
      const len = Math.max(String(h).length, ...rows.map(r => String(r[i] ?? '').length));
      return { wch: Math.min(50, Math.max(8, len * 1.6)) };
    });
    ws['!autofilter'] = { ref: X.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: rows.length, c: headers.length - 1 } }) };
    const wb = X.utils.book_new();
    X.utils.book_append_sheet(wb, ws, sheetName);
    const out = X.write(wb, { bookType: 'xlsx', type: 'array' });
    return new Blob([out], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  }

  return { lib, readFile, prepare, toItems, guessMap, phoneMiddle, exportRows };
})();
