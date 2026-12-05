'use strict';
/* ---------- 공휴일 ----------
   양력 공휴일 + 음력 공휴일(설날·부처님오신날·추석) + 대체공휴일을 계산해요.
   선거일 같은 임시공휴일은 들어 있지 않아요. 음력은 events.js의 Lunar를 써요. */

const SOLAR_HOLIDAYS = [
  [1, 1, '신정'], [3, 1, '삼일절'], [5, 5, '어린이날'], [6, 6, '현충일'],
  [8, 15, '광복절'], [10, 3, '개천절'], [10, 9, '한글날'], [12, 25, '성탄절'],
];
// 주말이나 다른 공휴일과 겹치면 대체공휴일이 생기는 날 (현충일·신정은 없음)
const SUBSTITUTE_ONE = ['삼일절', '어린이날', '광복절', '개천절', '한글날', '부처님오신날', '성탄절'];

const holidayCache = new Map();
const addDays = (ds, n) => { const d = parseDate(ds); d.setDate(d.getDate() + n); return toDateStr(d); };
const dowOf = ds => parseDate(ds).getDay();

function holidaysOf(y) {
  if (holidayCache.has(y)) return holidayCache.get(y);
  const map = new Map(); // ds → [이름]
  const add = (ds, name) => { if (!map.has(ds)) map.set(ds, []); map.get(ds).push(name); };
  for (const [m, d, name] of SOLAR_HOLIDAYS) add(`${y}-${pad(m)}-${pad(d)}`, name);

  const groups = []; // 설날·추석 연휴
  if (Lunar.ok) {
    const lunarDay = (m, d) => (Lunar.solarDates(y, m, d, false).find(x => x.ly === y) || {}).ds;
    const seol = lunarDay(1, 1);
    if (seol) {
      const g = [addDays(seol, -1), seol, addDays(seol, 1)];
      g.forEach((ds, i) => add(ds, i === 1 ? '설날' : '설날 연휴'));
      groups.push({ days: g, name: '설날' });
    }
    const buddha = lunarDay(4, 8);
    if (buddha) add(buddha, '부처님오신날');
    const chuseok = lunarDay(8, 15);
    if (chuseok) {
      const g = [addDays(chuseok, -1), chuseok, addDays(chuseok, 1)];
      g.forEach((ds, i) => add(ds, i === 1 ? '추석' : '추석 연휴'));
      groups.push({ days: g, name: '추석' });
    }
  }

  // 대체공휴일: 그다음의 첫 평일(토·일·공휴일이 아닌 날)
  const isOff = ds => map.has(ds) || dowOf(ds) === 0 || dowOf(ds) === 6;
  const nextWorkday = ds => { let d = addDays(ds, 1); while (isOff(d)) d = addDays(d, 1); return d; };
  const substitutes = [];
  // 설날·추석: 연휴 중 일요일이 있거나 다른 공휴일과 겹치면
  for (const g of groups) {
    if (g.days.some(ds => dowOf(ds) === 0 || map.get(ds).length > 1)) substitutes.push(g.days[g.days.length - 1]);
  }
  // 그 밖의 날: 토·일이거나 다른 공휴일과 겹치면
  for (const [ds, names] of [...map.entries()].sort()) {
    if (!names.some(n => SUBSTITUTE_ONE.includes(n))) continue;
    if (dowOf(ds) === 0 || dowOf(ds) === 6 || names.length > 1) substitutes.push(ds);
  }
  for (const from of substitutes.sort()) {
    const d = nextWorkday(from);
    if (d.startsWith(String(y))) add(d, '대체공휴일');
  }
  holidayCache.set(y, map);
  return map;
}
const holidaysOn = ds => holidaysOf(Number(ds.slice(0, 4))).get(ds) || [];
// 캘린더 칸에 넣을 짧은 이름
function holidayShort(ds) {
  const n = holidaysOn(ds);
  if (!n.length) return '';
  const main = n.find(x => x !== '대체공휴일' && !x.endsWith('연휴')) || n[0];
  return main === '대체공휴일' ? '대체' : main.replace(' 연휴', '').replace('부처님오신날', '석가탄신일').slice(0, 5);
}
