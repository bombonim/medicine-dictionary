// 가족이 보약 — 안드로이드 앱
// 웹 앱(https://bombonim.github.io/medicine-dictionary/family/)을 그대로 띄우고,
// 사진을 고를 때는 앱이 직접 "갤러리 / 카메라 / 파일" 선택 창을 보여 줍니다.
// 오늘의 한마디·생일·기념일 알림은 웹 앱이 일정을 넘겨 주면 휴대폰 안에서 예약합니다.
// 가족 새 게시물 알림: 앱이 꺼져 있어도 15분쯤마다(안드로이드가 정함) 서버에 새 게시물이 있는지 확인합니다.
import 'dart:convert';
import 'dart:io';
import 'dart:ui' show DartPluginRegistrant;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_local_notifications/flutter_local_notifications.dart';
import 'package:image_picker/image_picker.dart';
import 'package:path_provider/path_provider.dart';
import 'package:share_plus/share_plus.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:timezone/data/latest_all.dart' as tzdata;
import 'package:timezone/timezone.dart' as tz;
import 'package:webview_flutter/webview_flutter.dart';
import 'package:webview_flutter_android/webview_flutter_android.dart';
import 'package:workmanager/workmanager.dart';

const String appUrl = 'https://bombonim.github.io/medicine-dictionary/family/';
const String appHost = 'bombonim.github.io';
const MethodChannel picker = MethodChannel('family/picker');

const Color lightBg = Color(0xFFF3F9FD);
const Color darkBg = Color(0xFF141B21);
const Color accent = Color(0xFF3D9FDC);

// 사진 창고와 같은 Supabase (공개용 키: 가족으로 등록된 기기만 읽을 수 있음)
const String supaUrl = 'https://uioylmrhsewjddtshclu.supabase.co';
const String supaKey = 'sb_publishable_kJC0Vj-S_UgxBDcx5oZUAA_TDeXQMEO';
const String postsTask = 'family-new-posts';

void main() async {
  WidgetsFlutterBinding.ensureInitialized();
  try {
    await initNotifications();
  } catch (_) {}
  try {
    await Workmanager().initialize(callbackDispatcher);
  } catch (_) {}
  runApp(const FamilyApp());
}

/* ---------- 가족 새 게시물 (백그라운드) ---------- */
@pragma('vm:entry-point')
void callbackDispatcher() {
  Workmanager().executeTask((task, input) async {
    try {
      DartPluginRegistrant.ensureInitialized();
      await checkNewPosts();
    } catch (_) {}
    return true;
  });
}

// 웹 앱이 넘긴 가족 공유 정보 저장 → 확인 작업 켜기/끄기
Future<void> saveFamilyConfig(String json) async {
  final cfg = jsonDecode(json) as Map<String, dynamic>;
  final prefs = await SharedPreferences.getInstance();
  final space = cfg['space'] as String?;
  final device = cfg['device'] as String?;
  final on = space != null && device != null && (cfg['posts'] as bool? ?? true);
  if (space != prefs.getString('fam_space')) {
    // 가족이 바뀌면 지금부터 올라오는 것만 알림
    await prefs.setString('fam_cursor', DateTime.now().toUtc().toIso8601String());
    await prefs.setStringList('fam_seen', []);
  }
  if (space != null && device != null) {
    await prefs.setString('fam_space', space);
    await prefs.setString('fam_device', device);
  } else {
    await prefs.remove('fam_space');
    await prefs.remove('fam_device');
  }
  await prefs.setBool('fam_posts_on', on);
  if (on) {
    final android = notifications.resolvePlatformSpecificImplementation<AndroidFlutterLocalNotificationsPlugin>();
    await android?.requestNotificationsPermission();
    await Workmanager().registerPeriodicTask(
      postsTask,
      postsTask,
      frequency: const Duration(minutes: 15),
      constraints: Constraints(networkType: NetworkType.connected),
    );
  } else {
    await Workmanager().cancelByUniqueName(postsTask);
  }
}

// 앱 안에서 이미 받은 게시물은 알리지 않게 기억
Future<void> markSeen(String json) async {
  final ids = ((jsonDecode(json) as Map<String, dynamic>)['ids'] as List? ?? const []).map((e) => e.toString());
  final prefs = await SharedPreferences.getInstance();
  final seen = [...?prefs.getStringList('fam_seen')];
  for (final id in ids) {
    if (!seen.contains(id)) seen.add(id);
  }
  await prefs.setStringList('fam_seen', seen.length > 300 ? seen.sublist(seen.length - 300) : seen);
}

Future<List<dynamic>> pullPosts(String space, String device, String? since) async {
  final client = HttpClient()..connectionTimeout = const Duration(seconds: 20);
  try {
    final req = await client.postUrl(Uri.parse('$supaUrl/rest/v1/rpc/family_posts_pull'));
    req.headers.set('apikey', supaKey);
    req.headers.set('Content-Type', 'application/json');
    req.add(utf8.encode(jsonEncode({'p_space': space, 'p_device': device, 'p_since': since})));
    final res = await req.close().timeout(const Duration(seconds: 30));
    final body = await res.transform(utf8.decoder).join();
    if (res.statusCode != 200) throw HttpException('pull ${res.statusCode}');
    return (jsonDecode(body) as List?) ?? const [];
  } finally {
    client.close();
  }
}

const NotificationDetails postDetails = NotificationDetails(
  android: AndroidNotificationDetails(
    'family-posts',
    '가족 새 게시물',
    channelDescription: '가족이 사진을 올리면 알려 줘요',
    importance: Importance.high,
    priority: Priority.high,
    color: accent,
  ),
);

Future<void> checkNewPosts() async {
  final prefs = await SharedPreferences.getInstance();
  await prefs.reload();
  final space = prefs.getString('fam_space');
  final device = prefs.getString('fam_device');
  if (space == null || device == null || !(prefs.getBool('fam_posts_on') ?? false)) return;
  final cursor = prefs.getString('fam_cursor');
  final rows = await pullPosts(space, device, cursor);
  final seen = [...?prefs.getStringList('fam_seen')];
  var latest = cursor ?? '';
  final fresh = <Map<String, dynamic>>[];
  for (final r in rows) {
    final row = r as Map<String, dynamic>;
    final at = row['server_at'] as String? ?? '';
    if (at.compareTo(latest) > 0) latest = at;
    final id = row['id'] as String? ?? '';
    if (row['deleted'] == true || row['author'] == device || id.isEmpty || seen.contains(id)) continue;
    seen.add(id);
    fresh.add(row);
  }
  if (latest.isNotEmpty) await prefs.setString('fam_cursor', latest);
  await prefs.setStringList('fam_seen', seen.length > 300 ? seen.sublist(seen.length - 300) : seen);
  if (fresh.isEmpty) return;

  String nameOf(Map<String, dynamic> row) {
    final data = row['data'];
    final author = data is Map ? data['author'] : null;
    final name = author is Map ? author['name'] : null;
    return (name is String && name.trim().isNotEmpty) ? name.trim() : '가족';
  }

  await notifications.initialize(const InitializationSettings(android: AndroidInitializationSettings('ic_notify')));
  String title;
  String body;
  String payload;
  if (fresh.length == 1) {
    final row = fresh.first;
    final name = nameOf(row);
    final data = row['data'] is Map ? row['data'] as Map : const {};
    final photos = (data['photos'] as List?)?.length ?? 0;
    final memo = (data['memo'] ?? data['text'] ?? '').toString().trim();
    title = '📷 $name${iga(name)} 새 사진을 올렸어요';
    body = memo.isNotEmpty ? memo : (photos > 1 ? '사진 $photos장' : '눌러서 보기');
    payload = 'post:${row['id']}';
  } else {
    final names = fresh.map(nameOf).toSet().toList();
    title = '📷 가족이 새 게시물 ${fresh.length}개를 올렸어요';
    body = names.join(', ');
    payload = 'home';
  }
  await notifications.show(2000 + DateTime.now().millisecondsSinceEpoch % 1000, title, body, postDetails, payload: payload);
}

// 받침에 따라 '이/가'
String iga(String word) {
  if (word.isEmpty) return '가';
  final c = word.codeUnitAt(word.length - 1);
  if (c < 0xAC00 || c > 0xD7A3) return '가';
  return (c - 0xAC00) % 28 == 0 ? '가' : '이';
}

/* ---------- 알림 ---------- */
final FlutterLocalNotificationsPlugin notifications = FlutterLocalNotificationsPlugin();
final RegExp openTarget = RegExp(r'^(word|question|home|post:[A-Za-z0-9]{1,40}|calendar:\d{4}-\d{2}-\d{2})$');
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
    '가족이 보약 알림',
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
      title: '가족이 보약',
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
    if (text.startsWith('family:') || text.startsWith('seen:')) {
      try {
        if (text.startsWith('family:')) {
          await saveFamilyConfig(text.substring('family:'.length));
        } else {
          await markSeen(text.substring('seen:'.length));
        }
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
