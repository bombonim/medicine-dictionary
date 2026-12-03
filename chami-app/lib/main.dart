// 참이의 하루 — 안드로이드 앱
// 웹 앱(https://bombonim.github.io/medicine-dictionary/)을 그대로 띄우고,
// 사진을 고를 때는 앱이 직접 "갤러리 / 카메라 / 파일" 선택 창을 보여 줍니다.
// 접종·몸무게·간식 알림은 웹 앱이 일정을 넘겨 주면 휴대폰 안에서 예약합니다.
import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_local_notifications/flutter_local_notifications.dart';
import 'package:image_picker/image_picker.dart';
import 'package:path_provider/path_provider.dart';
import 'package:share_plus/share_plus.dart';
import 'package:timezone/data/latest_all.dart' as tzdata;
import 'package:timezone/timezone.dart' as tz;
import 'package:webview_flutter/webview_flutter.dart';
import 'package:webview_flutter_android/webview_flutter_android.dart';

const String appUrl = 'https://bombonim.github.io/medicine-dictionary/';
const String appHost = 'bombonim.github.io';
const MethodChannel picker = MethodChannel('chami/picker');

const Color lightBg = Color(0xFFFFF8F1);
const Color darkBg = Color(0xFF1C1814);
const Color accent = Color(0xFFF08A4B);

void main() async {
  WidgetsFlutterBinding.ensureInitialized();
  try {
    await initNotifications();
  } catch (_) {}
  runApp(const ChamiApp());
}

/* ---------- 알림 ---------- */
final FlutterLocalNotificationsPlugin notifications = FlutterLocalNotificationsPlugin();
const Set<String> openTargets = {'weight', 'snack', 'vaccine'};
String? pendingOpen; // 알림을 눌러 앱이 열렸을 때 갈 화면
void Function(String target)? onNotificationOpen;

void handleOpen(String? target) {
  if (target == null || !openTargets.contains(target)) return;
  if (onNotificationOpen != null) {
    onNotificationOpen!(target);
  } else {
    pendingOpen = target;
  }
}

Future<void> initNotifications() async {
  tzdata.initializeTimeZones();
  tz.setLocalLocation(tz.getLocation('Asia/Seoul'));
  await notifications.initialize(
    const InitializationSettings(android: AndroidInitializationSettings('ic_notify')),
    onDidReceiveNotificationResponse: (r) => handleOpen(r.payload),
  );
  final launch = await notifications.getNotificationAppLaunchDetails();
  if (launch?.didNotificationLaunchApp ?? false) handleOpen(launch!.notificationResponse?.payload);
}

const NotificationDetails reminderDetails = NotificationDetails(
  android: AndroidNotificationDetails(
    'chami-reminders',
    '참이 알림',
    channelDescription: '접종 예정일, 몸무게 재기, 간식 기록 알림',
    importance: Importance.high,
    priority: Priority.high,
    color: accent,
  ),
);

List<int> hm(String s) => s.split(':').map(int.parse).toList();

// 'YYYY-MM-DDTHH:MM' (한국 시간)
tz.TZDateTime parseAt(String s) {
  final parts = s.split('T');
  final d = parts[0].split('-').map(int.parse).toList();
  final t = hm(parts[1]);
  return tz.TZDateTime(tz.local, d[0], d[1], d[2], t[0], t[1]);
}

// 다음 그 시각 (dow: 0=일요일 … 6=토요일, 웹 앱과 같음)
tz.TZDateTime nextTime(String time, {int? dow}) {
  final now = tz.TZDateTime.now(tz.local);
  final t = hm(time);
  var at = tz.TZDateTime(tz.local, now.year, now.month, now.day, t[0], t[1]);
  final weekday = dow == null ? null : (dow == 0 ? DateTime.sunday : dow);
  while (!at.isAfter(now) || (weekday != null && at.weekday != weekday)) {
    at = at.add(const Duration(days: 1));
  }
  return at;
}

Future<void> scheduleAll(String json) async {
  final data = jsonDecode(json) as Map<String, dynamic>;
  final vax = (data['vax'] as List?) ?? const [];
  final snack = (data['snack'] as List?) ?? const [];
  final weight = data['weight'] as Map<String, dynamic>?;

  if (vax.isNotEmpty || snack.isNotEmpty || weight != null) {
    final android = notifications.resolvePlatformSpecificImplementation<AndroidFlutterLocalNotificationsPlugin>();
    await android?.requestNotificationsPermission();
  }
  await notifications.cancelAll();
  const mode = AndroidScheduleMode.inexactAllowWhileIdle;

  Future<void> safe(Future<void> Function() f) async {
    try {
      await f();
    } catch (_) {}
  }

  for (var i = 0; i < snack.length && i < 4; i++) {
    await safe(() => notifications.zonedSchedule(
          100 + i,
          '참이 간식 기록할 시간이에요',
          '오늘 먹은 간식과 양을 남겨 주세요',
          nextTime(snack[i] as String),
          reminderDetails,
          androidScheduleMode: mode,
          matchDateTimeComponents: DateTimeComponents.time,
          payload: 'snack',
        ));
  }
  if (weight != null) {
    await safe(() => notifications.zonedSchedule(
          200,
          '참이 몸무게 잴 시간이에요',
          '이번 주 몸무게를 기록해 주세요',
          nextTime(weight['time'] as String, dow: (weight['dow'] as num).toInt()),
          reminderDetails,
          androidScheduleMode: mode,
          matchDateTimeComponents: DateTimeComponents.dayOfWeekAndTime,
          payload: 'weight',
        ));
  }
  final now = tz.TZDateTime.now(tz.local);
  for (var i = 0; i < vax.length && i < 60; i++) {
    final v = vax[i] as Map<String, dynamic>;
    final at = parseAt(v['at'] as String);
    if (!at.isAfter(now)) continue;
    await safe(() => notifications.zonedSchedule(
          1000 + i,
          v['title'] as String,
          v['body'] as String,
          at,
          reminderDetails,
          androidScheduleMode: mode,
          payload: 'vaccine',
        ));
  }
}

class ChamiApp extends StatelessWidget {
  const ChamiApp({super.key});

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: '참이의 하루',
      debugShowCheckedModeBanner: false,
      theme: ThemeData(colorSchemeSeed: accent, useMaterial3: true, brightness: Brightness.light),
      darkTheme: ThemeData(colorSchemeSeed: accent, useMaterial3: true, brightness: Brightness.dark),
      home: const WebPage(),
    );
  }
}

class WebPage extends StatefulWidget {
  const WebPage({super.key});

  @override
  State<WebPage> createState() => _WebPageState();
}

class _WebPageState extends State<WebPage> {
  late final WebViewController controller;
  bool loading = true;
  bool failed = false;

  @override
  void initState() {
    super.initState();
    controller = WebViewController()
      ..setJavaScriptMode(JavaScriptMode.unrestricted)
      ..setBackgroundColor(lightBg)
      ..setNavigationDelegate(NavigationDelegate(
        onPageStarted: (_) => setState(() => failed = false),
        onPageFinished: (_) {
          setState(() => loading = false);
          final target = pendingOpen;
          pendingOpen = null;
          if (target != null) openInWeb(target);
        },
        onWebResourceError: (error) {
          if (error.isForMainFrame ?? false) {
            setState(() {
              failed = true;
              loading = false;
            });
          }
        },
        onNavigationRequest: (request) {
          final uri = Uri.tryParse(request.url);
          if (uri == null) return NavigationDecision.prevent;
          if (uri.host == appHost || uri.scheme == 'blob' || uri.scheme == 'data' || uri.scheme == 'about') {
            return NavigationDecision.navigate;
          }
          return NavigationDecision.prevent;
        },
      ))
      ..addJavaScriptChannel('ChamiApp', onMessageReceived: onMessage)
      ..setOnJavaScriptAlertDialog((request) async {
        await showDialog<void>(
          context: context,
          builder: (ctx) => AlertDialog(
            content: Text(request.message),
            actions: [TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('확인'))],
          ),
        );
      })
      ..setOnJavaScriptConfirmDialog((request) async {
        final ok = await showDialog<bool>(
          context: context,
          builder: (ctx) => AlertDialog(
            content: Text(request.message),
            actions: [
              TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('취소')),
              TextButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('확인')),
            ],
          ),
        );
        return ok ?? false;
      })
      ..loadRequest(Uri.parse(appUrl));

    onNotificationOpen = openInWeb;

    final platform = controller.platform;
    if (platform is AndroidWebViewController) {
      platform.setOnShowFileSelector(onFileSelector);
    }
  }

  // 웹 앱의 <input type="file"> 을 눌렀을 때
  Future<List<String>> onFileSelector(FileSelectorParams params) async {
    final multiple = params.mode == FileSelectorMode.openMultiple;
    final types = params.acceptTypes.map((t) => t.trim()).where((t) => t.isNotEmpty).toList();
    final imageOnly = types.isNotEmpty && types.every((t) => t.startsWith('image/'));

    // 사진이 아닌 파일(백업 불러오기)은 바로 파일 선택으로
    if (!imageOnly) return pickNative('files', multiple, '*/*');

    if (!mounted) return [];
    final choice = await showModalBottomSheet<String>(
      context: context,
      showDragHandle: true,
      builder: (ctx) => SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(20, 0, 20, 24),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const Padding(
                padding: EdgeInsets.only(left: 4, bottom: 16),
                child: Text('작업 선택', style: TextStyle(fontSize: 20, fontWeight: FontWeight.w700)),
              ),
              Row(
                mainAxisAlignment: MainAxisAlignment.spaceAround,
                children: [
                  _ChoiceButton(icon: Icons.photo_library_rounded, label: '갤러리', onTap: () => Navigator.pop(ctx, 'gallery')),
                  _ChoiceButton(icon: Icons.photo_camera_rounded, label: '카메라', onTap: () => Navigator.pop(ctx, 'camera')),
                  _ChoiceButton(icon: Icons.folder_rounded, label: '파일', onTap: () => Navigator.pop(ctx, 'files')),
                ],
              ),
            ],
          ),
        ),
      ),
    );
    if (choice == null) return [];
    if (choice == 'camera') {
      try {
        final shot = await ImagePicker().pickImage(source: ImageSource.camera, maxWidth: 2400, imageQuality: 90);
        return shot == null ? [] : [Uri.file(shot.path).toString()];
      } catch (_) {
        return [];
      }
    }
    return pickNative(choice, multiple, 'image/*');
  }

  Future<List<String>> pickNative(String source, bool multiple, String mime) async {
    try {
      final result = await picker.invokeMethod<List<dynamic>>('pick', {
        'source': source,
        'multiple': multiple,
        'mime': mime,
      });
      return (result ?? []).map((e) => e.toString()).toList();
    } catch (_) {
      return [];
    }
  }

  // 알림을 누르면 웹 앱의 해당 건강 기록 화면으로
  void openInWeb(String target) {
    if (!openTargets.contains(target)) return;
    controller.runJavaScript("window.chamiOpen && window.chamiOpen('$target')").catchError((_) {});
  }

  // 웹 앱 → 앱: 알림 예약, 백업 파일 저장(공유 창으로 내 파일·드라이브·카톡 등에 저장)
  Future<void> onMessage(JavaScriptMessage message) async {
    final text = message.message;
    if (text.startsWith('notify:')) {
      try {
        await scheduleAll(text.substring('notify:'.length));
      } catch (_) {}
      return;
    }
    if (!text.startsWith('backup:')) return;
    final newline = text.indexOf('\n');
    if (newline < 0) return;
    final name = text.substring('backup:'.length, newline).replaceAll(RegExp(r'[\\/:*?"<>|]'), '_');
    final json = text.substring(newline + 1);
    try {
      final dir = await getTemporaryDirectory();
      final file = File('${dir.path}/$name');
      await file.writeAsString(json);
      await Share.shareXFiles([XFile(file.path, mimeType: 'application/json')], subject: name);
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('백업 파일을 저장하지 못했어요')));
    }
  }

  void retry() {
    setState(() {
      failed = false;
      loading = true;
    });
    controller.reload();
  }

  @override
  Widget build(BuildContext context) {
    final dark = MediaQuery.platformBrightnessOf(context) == Brightness.dark;
    final bg = dark ? darkBg : lightBg;
    SystemChrome.setSystemUIOverlayStyle(SystemUiOverlayStyle(
      statusBarColor: bg,
      statusBarIconBrightness: dark ? Brightness.light : Brightness.dark,
      systemNavigationBarColor: bg,
      systemNavigationBarIconBrightness: dark ? Brightness.light : Brightness.dark,
    ));
    return PopScope(
      canPop: false,
      onPopInvokedWithResult: (didPop, _) async {
        if (didPop) return;
        // 웹 앱 안의 창(글쓰기, 상세)은 뒤로가기로 닫히도록
        if (await controller.canGoBack()) {
          await controller.goBack();
        } else {
          await SystemNavigator.pop();
        }
      },
      child: Scaffold(
        backgroundColor: bg,
        body: SafeArea(
          child: Stack(
            children: [
              WebViewWidget(controller: controller),
              if (loading && !failed) const Center(child: CircularProgressIndicator(color: accent)),
              if (failed)
                Container(
                  color: bg,
                  alignment: Alignment.center,
                  padding: const EdgeInsets.all(32),
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      const Icon(Icons.wifi_off_rounded, size: 48, color: accent),
                      const SizedBox(height: 16),
                      const Text('인터넷에 연결할 수 없어요', style: TextStyle(fontSize: 18, fontWeight: FontWeight.w700)),
                      const SizedBox(height: 6),
                      const Text('처음 한 번은 인터넷이 필요해요. 연결을 확인하고 다시 시도해 주세요.', textAlign: TextAlign.center),
                      const SizedBox(height: 20),
                      FilledButton(onPressed: retry, child: const Text('다시 시도')),
                    ],
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }
}

class _ChoiceButton extends StatelessWidget {
  const _ChoiceButton({required this.icon, required this.label, required this.onTap});

  final IconData icon;
  final String label;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(20),
      child: Padding(
        padding: const EdgeInsets.all(8),
        child: Column(
          children: [
            Container(
              width: 64,
              height: 64,
              decoration: BoxDecoration(color: accent.withValues(alpha: 0.15), borderRadius: BorderRadius.circular(20)),
              child: Icon(icon, size: 32, color: accent),
            ),
            const SizedBox(height: 8),
            Text(label, style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w600)),
          ],
        ),
      ),
    );
  }
}
