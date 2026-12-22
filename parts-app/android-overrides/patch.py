# flutter create 결과에 앱 이름, 화면 파일, 서명을 넣습니다.
import pathlib, re, shutil

app = pathlib.Path('android/app')
manifest = app / 'src/main/AndroidManifest.xml'
m = manifest.read_text()
assert 'android:label="parts_finder"' in m
m = m.replace('android:label="parts_finder"', 'android:label="부품 위치"')
manifest.write_text(m)
shutil.copy('android-overrides/MainActivity.kt', next(app.rglob('MainActivity.kt')))
shutil.copytree('android-overrides/res', app / 'src/main/res', dirs_exist_ok=True)

pathlib.Path('assets').mkdir(exist_ok=True)
shutil.copy('../parts-finder/index.html', 'assets/index.html')
pub = pathlib.Path('pubspec.yaml')
p = pub.read_text()
p, n = re.subn(r'(?m)^  uses-material-design: true$', '  uses-material-design: true\n  assets:\n    - assets/index.html', p)
assert n == 1, 'pubspec flutter section not found'
pub.write_text(p)

# 서명 키는 참이의 하루와 같은 것(앱 ID가 달라 따로 설치됨). 늘 같은 키라 새 버전을 덮어 설치할 수 있음
if (app / 'chami-release.jks').exists():
    kts = app / 'build.gradle.kts'
    g = kts.read_text()
    g = g.replace('android {', '''android {
    signingConfigs {
        create("chami") {
            storeFile = file("chami-release.jks")
            storePassword = "chami-diary"
            keyAlias = "chami"
            keyPassword = "chami-diary"
        }
    }''', 1)
    g, n = re.subn(r'signingConfig\s*=\s*signingConfigs\.getByName\("debug"\)', 'signingConfig = signingConfigs.getByName("chami")', g)
    assert n >= 1, 'release signingConfig not found'
    kts.write_text(g)
    print('signing: release key')
else:
    print('signing: debug key')
