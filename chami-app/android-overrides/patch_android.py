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
