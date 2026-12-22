# 에뮬레이터에서 앱을 실제로 눌러 봅니다: 부품 추가 → 강제 종료 → 다시 켜도 남아 있는지, 덮어 설치해도 남는지, 백업 창
import re, subprocess, sys, time, os
PKG = 'com.bombonim.parts_finder'
os.makedirs('shots', exist_ok=True)
def adb(*a, **k): return subprocess.run(['adb', *a], capture_output=True, timeout=120, **k).stdout
def shot(n): open(f'shots/{n}.png', 'wb').write(adb('exec-out', 'screencap', '-p'))
def dump():
    for _ in range(5):
        adb('shell', 'uiautomator', 'dump', '/sdcard/u.xml')
        x = adb('exec-out', 'cat', '/sdcard/u.xml').decode('utf8', 'replace')
        if '<node' in x: return x
        time.sleep(2)
    return ''
def nodes():
    for n in re.findall(r'<node [^>]*>', dump()):
        g = dict(re.findall(r'([\w-]+)="([^"]*)"', n))
        b = list(map(int, re.findall(r'\d+', g.get('bounds', '0'))))
        yield g.get('text') or g.get('content-desc') or '', g, b
def find(t, wait=40, exact=False):
    end = time.time() + wait
    while time.time() < end:
        for s, g, b in nodes():
            if (s == t if exact else t in s) and len(b) == 4 and b[2] > b[0] and b[3] > b[1]: return b
        time.sleep(1)
    shot('fail'); print('화면에 없음:', t, [s for s, _, _ in nodes() if s][:60]); sys.exit(1)
def tap(t, **k):
    b = find(t, **k); adb('shell', 'input', 'tap', str((b[0] + b[2]) // 2), str((b[1] + b[3]) // 2)); time.sleep(1.5)
def start(): adb('shell', 'monkey', '-p', PKG, '-c', 'android.intent.category.LAUNCHER', '1'); time.sleep(6)
apk = sys.argv[1]
print(adb('install', '-r', apk).decode())
adb('shell', 'svc', 'wifi', 'disable'); adb('shell', 'svc', 'data', 'disable')  # 인터넷 없이
start(); find('부품 위치 찾기', wait=120); shot('1-start')
from PIL import Image
im = Image.open('shots/1-start.png').convert('RGB').resize((270, 600)); px = list(im.getdata())
black = sum(max(c) < 40 for c in px) / len(px); white = sum(min(c) > 250 for c in px) / len(px)
print(f'검정 {black:.0%} 흰색 {white:.0%}'); assert black < .11 and .3 < white < .9, '색이 깨짐'; print('ok 색')
tap('부품 추가', exact=True); time.sleep(2)
adb('shell', 'input', 'text', 'Pump77'); time.sleep(1); adb('shell', 'input', 'keyevent', '4'); time.sleep(1); shot('2-form')
tap('저장', exact=True); find('Pump77'); shot('3-added')
time.sleep(6); adb('shell', 'am', 'force-stop', PKG); start(); find('Pump77'); shot('4-after-kill'); print('ok 강제 종료 뒤에도 남음')
adb('install', '-r', apk); start(); find('Pump77'); print('ok 덮어 설치해도 남음')
tap('백업', exact=True); shot('5-backup'); tap('자동 백업에서'); find('바꾸기 전 내용'); shot('6-auto'); print('ok 자동 백업')
adb('shell', 'input', 'keyevent', '4'); time.sleep(1.5); find('부품 추가', exact=True); print('ok 뒤로 가기로 창 닫힘')
tap('백업', exact=True); tap('백업 파일 저장'); time.sleep(4); shot('7-share')
top = adb('shell', 'dumpsys', 'activity', 'activities').decode(); assert re.search(r'(?i)chooser|resolver', top), '공유 창이 열리지 않음'; print('ok 공유 창')
adb('shell', 'input', 'keyevent', '4'); time.sleep(2)
import json
shelf = [{'id': 's', 'cells': 1}]
json.dump({'zones': [{'id': 'out', 'name': '실외', 'w': 162, 'h': 132}], 'models': [], 'places': [{'id': 'l', 'part': 'p', 'rack': 'r', 'shelf': 's', 'cell': 0}],
           'racks': [{'id': 'r', 'kind': 'rack', 'name': 'Z9', 'zone': 'out', 'x': 80, 'y': 60, 'len': 12, 'dep': 8, 'rot': 0, 'shelves': shelf}],
           'parts': [{'id': 'p', 'name': 'Restored99', 'models': [], 'note': ''}], 'savedAt': 1}, open('test-backup.json', 'w'))
adb('push', 'test-backup.json', '/sdcard/Download/test-backup.json')
adb('shell', 'content', 'call', '--uri', 'content://media', '--method', 'scan_volume', '--arg', 'external_primary'); time.sleep(3)
tap('백업 파일 고르기'); time.sleep(4); shot('8-picker')
top = adb('shell', 'dumpsys', 'activity', 'activities').decode(); assert 'documentsui' in top, '파일 선택이 열리지 않음'; print('ok 파일 선택 창')
tap('test-backup'); find('이 백업을 불러올까요'); shot('9-restore'); tap('바꾸기', exact=True); find('Restored99'); print('ok 백업 파일 불러오기')
time.sleep(6); adb('shell', 'am', 'force-stop', PKG); start(); find('Restored99'); shot('10-restored'); print('ok 불러온 내용이 다시 켜도 남음')
