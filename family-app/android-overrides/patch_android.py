# 알림(flutter_local_notifications)에 필요한 안드로이드 설정을 flutter create 결과에 덧붙입니다.
import pathlib, re

manifest = pathlib.Path('android/app/src/main/AndroidManifest.xml')
m = manifest.read_text()
perms = ['android.permission.INTERNET', 'android.permission.POST_NOTIFICATIONS', 'android.permission.RECEIVE_BOOT_COMPLETED']
for p in perms:
    if p not in m:
        m = m.replace('<application', f'<uses-permission android:name="{p}"/>\n    <application', 1)
receivers = '''
        <receiver android:exported="false" android:name="com.dexterous.flutterlocalnotifications.ScheduledNotificationReceiver" />
        <receiver android:exported="false" android:name="com.dexterous.flutterlocalnotifications.ScheduledNotificationBootReceiver">
            <intent-filter>
                <action android:name="android.intent.action.BOOT_COMPLETED"/>
                <action android:name="android.intent.action.MY_PACKAGE_REPLACED"/>
                <action android:name="android.intent.action.QUICKBOOT_POWERON" />
                <action android:name="com.htc.intent.action.QUICKBOOT_POWERON"/>
            </intent-filter>
        </receiver>
    </application>'''
if 'ScheduledNotificationReceiver' not in m:
    m = m.replace('</application>', receivers.lstrip('\n'), 1)
manifest.write_text(m)

kts = pathlib.Path('android/app/build.gradle.kts')
groovy = pathlib.Path('android/app/build.gradle')
if kts.exists():
    g = kts.read_text()
    if 'isCoreLibraryDesugaringEnabled' not in g:
        g, n = re.subn(r'compileOptions\s*\{', 'compileOptions {\n        isCoreLibraryDesugaringEnabled = true', g, count=1)
        assert n == 1, 'compileOptions not found'
        g += '\ndependencies {\n    coreLibraryDesugaring("com.android.tools:desugar_jdk_libs:2.1.4")\n}\n'
    kts.write_text(g)
    print(g)
else:
    g = groovy.read_text()
    if 'coreLibraryDesugaringEnabled' not in g:
        g, n = re.subn(r'compileOptions\s*\{', 'compileOptions {\n        coreLibraryDesugaringEnabled true', g, count=1)
        assert n == 1, 'compileOptions not found'
        g += "\ndependencies {\n    coreLibraryDesugaring 'com.android.tools:desugar_jdk_libs:2.1.4'\n}\n"
    groovy.write_text(g)
    print(g)
print(manifest.read_text())

# 서명 키(GitHub Secrets의 CHAMI_KEYSTORE_B64)가 있으면 늘 같은 키로 서명
# → 새 APK를 기존 앱 위에 덮어 설치할 수 있음
if pathlib.Path('android/app/chami-release.jks').exists():
    target = kts if kts.exists() else groovy
    g = target.read_text()
    if kts.exists():
        sign = '''
    signingConfigs {
        create("chami") {
            storeFile = file("chami-release.jks")
            storePassword = "chami-diary"
            keyAlias = "chami"
            keyPassword = "chami-diary"
        }
    }
'''
        pat, rep = r'signingConfig\s*=\s*signingConfigs\.getByName\("debug"\)', 'signingConfig = signingConfigs.getByName("chami")'
    else:
        sign = '''
    signingConfigs {
        chami {
            storeFile file("chami-release.jks")
            storePassword "chami-diary"
            keyAlias "chami"
            keyPassword "chami-diary"
        }
    }
'''
        pat, rep = r'signingConfig\s*=?\s*signingConfigs\.debug', 'signingConfig signingConfigs.chami'
    g = g.replace('android {', 'android {' + sign, 1)
    g, n = re.subn(pat, rep, g)
    assert n >= 1, 'release signingConfig not found'
    target.write_text(g)
    print('signing: chami key')
else:
    print('signing: debug key (CHAMI_KEYSTORE_B64 secret not set)')
