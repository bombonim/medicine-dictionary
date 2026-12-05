// 평호경현보미윤성 — 안드로이드 앱
// 웹 앱(https://bombonim.github.io/medicine-dictionary/family/)을 그대로 띄우고,
// 사진을 고를 때는 앱이 직접 "갤러리 / 카메라 / 파일" 선택 창을 보여 줍니다.
// 오늘의 한마디·생일·기념일 알림은 웹 앱이 일정을 넘겨 주면 휴대폰 안에서 예약합니다.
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

const String appUrl = 'https://bombonim.github.io/medicine-dictionary/family/';
const String appHost = 'bombonim.github.io';
const MethodChannel picker = MethodChannel('family/picker');

const Color lightBg = Color(0xFFF3F9FD);
const Color darkBg = Color(0xFF141B21);
const Color accent = Color(0xFF3D9FDC);

void main() async {
  WidgetsFlutterBinding.ensureInitialized();
  try {
    await initNotifications();
  } catch (_) {}
  runApp(const FamilyApp());
}

/* ---------- 알림 ---------- */
final FlutterLocalNotificationsPlugin notifications = FlutterLocalNotificationsPlugin();
final RegExp openTarget = RegExp(r'^(word|question|calendar:\d{4}-\d{2}-\d{2})$');
String? pendingOpen; // 알림을 눌러 앱이 열렸을 때 갈 화면
void Function(String target)? onNotificationOpen;

void handleOpen(String? target) {
  if (target == null || !openTarget.hasMatch(target)) return;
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
    'family-reminders',
    '평호경현보미윤성 알림',
    channelDescription: '오늘의 한마디, 질문 차례, 생일·기념일 알림',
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

// 웹 앱이 만든 알림 목록 { items: [{ at, title, body, open }] } 을 모두 예약 (예전 것은 지움)
Future<void> scheduleAll(String json) async {
  final data = jsonDecode(json) as Map<String, dynamic>;
  final items = (data['items'] as List?) ?? const [];

  if (items.isNotEmpty) {
    final android = notifications.resolvePlatformSpecificImplementation<AndroidFlutterLocalNotificationsPlugin>();
    await android?.requestNotificationsPermission();
  }
  await notifications.cancelAll();
  const mode = AndroidScheduleMode.inexactAllowWhileIdle;
  final now = tz.TZDateTime.now(tz.local);
  for (var i = 0; i < items.length && i < 200; i++) {
    try {
      final v = items[i] as Map<String, dynamic>;
      final at = parseAt(v['at'] as String);
      if (!at.isAfter(now)) continue;
      await notifications.zonedSchedule(
        1000 + i,
        v['title'] as String,
        v['body'] as String,
        at,
        reminderDetails,
        androidScheduleMode: mode,
        payload: v['open'] as String?,
      );
    } catch (_) {}
  }
}

class FamilyApp extends StatelessWidget {
  const FamilyApp({super.key});

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: '평호경현보미윤성',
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
      ..addJavaScriptChannel('FamilyApp', onMessageReceived: onMessage)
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

  // 알림을 누르면 웹 앱의 한마디 쓰기 / 내일 질문 정하기 / 캘린더 그 날로
  void openInWeb(String target) {
    if (!openTarget.hasMatch(target)) return;
    controller.runJavaScript("window.familyOpen && window.familyOpen('$target')").catchError((_) {});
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
