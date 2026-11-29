// 사진 분석 → 추천 태그
// 1) 기기 안에서 도는 이미지 인식 모델(MobileNet v2, TensorFlow.js) — 사진은 외부로 전송되지 않음
// 2) 색감 분석(풀밭/하늘/밤 등)
// 3) 날짜(계절/주말)
const Analyzer = (() => {
  const TFJS_URL = 'https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@4.22.0/dist/tf.min.js';
  const MOBILENET_URL = 'https://cdn.jsdelivr.net/npm/@tensorflow-models/mobilenet@2.1.1/dist/mobilenet.min.js';
  const MODEL_URL = 'https://storage.googleapis.com/tfjs-models/savedmodel/mobilenet_v2_1.0_224/model.json';

  let modelP = null;

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src; s.async = true; s.crossOrigin = 'anonymous';
      s.onload = resolve; s.onerror = () => reject(new Error('load failed: ' + src));
      document.head.appendChild(s);
    });
  }

  function loadModel() {
    if (modelP) return modelP;
    modelP = (async () => {
      if (!window.tf) await loadScript(TFJS_URL);
      if (!window.mobilenet) await loadScript(MOBILENET_URL);
      return window.mobilenet.load({ version: 2, alpha: 1.0, modelUrl: MODEL_URL, inputRange: [0, 1] });
    })();
    modelP.catch(() => { modelP = null; }); // 실패하면 다음에 다시 시도
    return modelP;
  }

  // ImageNet 클래스 이름 → 한국어 태그
  const DOG_RE = /\b(dog|retriever|terrier|spaniel|poodle|hound|collie|shepherd|sheepdog|bulldog|mastiff|schnauzer|setter|pointer|corgi|chihuahua|pug|maltese|pomeranian|shih-tzu|samoyed|husky|malamute|beagle|dalmatian|papillon|pinscher|keeshond|chow|basenji|boxer|great dane|newfoundland|pekinese|lhasa|griffon|whippet|greyhound|borzoi|saluki|wolfhound|bloodhound|basset|briard|kelpie|komondor|kuvasz|malinois|groenendael|schipperke|leonberg|pyrenees|bernese|appenzeller|entlebucher|vizsla|weimaraner|brittany|clumber|springer|labrador|elkhound|coonhound|foxhound|ridgeback|deerhound|pembroke|cardigan|airedale|cairn|bedlington|norfolk|norwich|lakeland|affenpinscher|papillon|toy terrier)\b/i;
  const BREEDS = [
    [/maltese/i, '말티즈'], [/poodle/i, '푸들'], [/pomeranian/i, '포메라니안'], [/shih-tzu/i, '시츄'],
    [/golden retriever/i, '골든리트리버'], [/labrador/i, '래브라도'], [/pembroke|cardigan/i, '웰시코기'],
    [/chihuahua/i, '치와와'], [/yorkshire/i, '요크셔테리어'], [/beagle/i, '비글'], [/samoyed/i, '사모예드'],
    [/siberian husky|eskimo dog/i, '허스키'], [/malamute/i, '말라뮤트'], [/border collie/i, '보더콜리'],
    [/shetland/i, '셸티'], [/pug/i, '퍼그'], [/french bulldog/i, '프렌치불독'], [/papillon/i, '빠삐용'],
    [/schnauzer/i, '슈나우저'], [/cocker spaniel/i, '코카스파니엘'], [/dalmatian/i, '달마시안'],
    [/bichon|lhasa|tibetan terrier/i, '비숑'], [/jindo|dingo/i, '진돗개'], [/pekinese/i, '페키니즈'],
    [/keeshond|spitz/i, '스피츠'], [/bernese/i, '버니즈마운틴독'], [/dachshund/i, '닥스훈트'],
  ];
  const CAT_RE = /\b(tabby|tiger cat|persian cat|siamese cat|egyptian cat)\b/i;
  const OBJECTS = [
    [/tennis ball|soccer ball|rugby ball|ping-pong ball|golf ball|basketball|volleyball|croquet ball/i, ['공놀이', '장난감']],
    [/teddy/i, ['인형', '장난감']],
    [/studio couch|sofa/i, ['소파', '집콕']],
    [/quilt|comforter|four-poster|pillow|sleeping bag/i, ['이불', '꿀잠']],
    [/crib|cradle|bassinet/i, ['아기침대', '꿀잠']],
    [/diaper/i, ['기저귀']], [/\bbib\b/i, ['턱받이']],
    [/bathtub|tub\b|shower/i, ['목욕']],
    [/seashore|sandbar|coast/i, ['바다', '여행']], [/lakeside|boathouse/i, ['호수', '산책']],
    [/\balp\b|valley|volcano|cliff/i, ['산', '여행']],
    [/park bench/i, ['공원', '산책']],
    [/car\b|minivan|convertible|jeep|cab\b|limousine|sports car|car mirror|car wheel/i, ['드라이브']],
    [/umbrella/i, ['비오는날']],
    [/christmas stocking/i, ['크리스마스']], [/jack-o'-lantern/i, ['할로윈']],
    [/sunglass/i, ['선글라스', '패션']], [/sweatshirt|jersey|cardigan|wool|poncho|fur coat/i, ['옷', '패션']],
    [/bow tie/i, ['나비넥타이', '패션']], [/cowboy hat|sombrero|bonnet|mortarboard|shower cap/i, ['모자', '패션']],
    [/pizza|cheeseburger|hotdog|hot dog|ice cream|trifle|bagel|pretzel|carbonara|plate|meat loaf|burrito|bakery|french loaf|strawberry|banana|orange|apple|corn|broccoli|cucumber/i, ['간식', '냠냠']],
    [/soup bowl|mixing bowl|bucket/i, ['밥시간']],
    [/bubble/i, ['비눗방울']], [/balloon/i, ['풍선']],
    [/daisy|pot, flowerpot|rapeseed|vase/i, ['꽃']],
    [/book jacket|bookcase|comic book|library/i, ['책']],
    [/swing\b/i, ['그네', '놀이터']], [/slide|go-kart/i, ['놀이터']],
    [/stroller|pram|baby carriage|jinrikisha/i, ['유모차', '산책']],
    [/shopping cart|grocery store|toyshop/i, ['나들이']],
    [/birthday|candle/i, ['생일']],
  ];

  function mapClasses(preds) {
    const out = new Map();
    const add = (t, s) => out.set(t, Math.max(out.get(t) || 0, s));
    let dogScore = 0, catScore = 0;
    for (const { className, probability: p } of preds) {
      const name = className.toLowerCase();
      if (!/hot ?dog/.test(name) && DOG_RE.test(name)) {
        dogScore += p;
        for (const [re, tag] of BREEDS) if (re.test(name) && p > 0.15) add(tag, p);
        continue;
      }
      if (CAT_RE.test(name)) { catScore += p; continue; }
      if (/\blynx\b/.test(name)) { catScore += p * 0.5; continue; }
      if (p < 0.06) continue;
      for (const [re, tags] of OBJECTS) if (re.test(name)) tags.forEach(t => add(t, p));
    }
    if (dogScore > 0.25) add('강아지', dogScore);
    if (catScore > 0.15) add('고양이', catScore);
    return out;
  }

  // 색감 분석
  function colorTags(canvas) {
    const out = new Map();
    const w = 48, h = 48;
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(canvas, 0, 0, w, h);
    const d = ctx.getImageData(0, 0, w, h).data;
    let lum = 0, green = 0, skyTop = 0, white = 0, n = w * h;
    for (let i = 0, px = 0; i < d.length; i += 4, px++) {
      const r = d[i], g = d[i + 1], b = d[i + 2];
      const L = 0.299 * r + 0.587 * g + 0.114 * b;
      lum += L;
      const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
      const sat = mx ? (mx - mn) / mx : 0;
      if (g > r * 1.08 && g > b * 1.05 && sat > 0.2 && L > 40) green++;
      if (px < w * (h / 3) && b > r * 1.12 && b > g * 0.95 && L > 110) skyTop++;
      if (L > 215 && sat < 0.1) white++;
    }
    lum /= n;
    if (green / n > 0.22) { out.set('풀밭', green / n); out.set('산책', 0.3); }
    if (skyTop / (w * h / 3) > 0.35) { out.set('하늘', 0.5); out.set('야외', 0.4); }
    if (lum < 55) out.set('밤', 0.4);
    else if (lum > 175 && white / n < 0.4) out.set('햇살', 0.25);
    return out;
  }

  function dateTags(dateStr) {
    const out = new Map();
    if (!dateStr) return out;
    const [y, m, d] = dateStr.split('-').map(Number);
    const season = m >= 3 && m <= 5 ? '봄' : m >= 6 && m <= 8 ? '여름' : m >= 9 && m <= 11 ? '가을' : '겨울';
    out.set(season, 0.2);
    const dow = new Date(y, m - 1, d).getDay();
    if (dow === 0 || dow === 6) out.set('주말', 0.15);
    return out;
  }

  // canvas: 분석할 이미지(이미 축소된 캔버스) / 결과: { tags: Map(tag→score), labels: [영문 클래스] }
  async function analyze(canvas, { useModel = true } = {}) {
    const tags = colorTags(canvas);
    let labels = [];
    if (useModel) {
      try {
        const model = await loadModel();
        const preds = await model.classify(canvas, 10);
        labels = preds.filter(p => p.probability > 0.05).map(p => p.className.split(',')[0].trim());
        for (const [t, s] of mapClasses(preds)) tags.set(t, Math.max(tags.get(t) || 0, s + 0.5));
      } catch (e) {
        console.warn('이미지 인식 모델을 불러오지 못했어요', e);
      }
    }
    return { tags, labels };
  }

  return { analyze, dateTags, loadModel };
})();
