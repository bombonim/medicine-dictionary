// 부품 위치 — 안드로이드 앱
// 화면(parts-finder/index.html)을 앱 안에 넣어서 띄웁니다. 인터넷 없이 동작하고, 웹 주소를 열지 않아요.
// 기록은 앱 안의 파일에 저장합니다.
//   data.json       지금 내용
//   data.prev.json  바로 앞 내용 (저장 중에 꺼졌을 때 대비)
//   auto/날짜.json  그날 처음 바꾸기 전 내용, 최근 14일치
import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:path_provider/path_provider.dart';
import 'package:share_plus/share_plus.dart';
import 'package:webview_flutter/webview_flutter.dart';
import 'package:webview_flutter_android/webview_flutter_android.dart';

const MethodChannel picker = MethodChannel('parts/picker');
const Color lightBg = Color(0xFFFFFFFF);
const Color darkBg = Color(0xFF131315);
const int keepDays = 14;

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  runApp(const PartsApp());
}

/* ---------- 저장소 ---------- */
class Store {
  Future<void> _queue = Future.value(); // 저장은 한 번에 하나씩, 들어온 순서대로

  Future<Directory> _dir() => getApplicationSupportDirectory();

  static bool _valid(String text) {
    try {
      return jsonDecode(text) is Map;
    } catch (_) {
      return false;
    }
  }

  Future<String?> _read(File f) async {
    try {
      if (!await f.exists()) return null;
      final text = await f.readAsString();
      return _valid(text) ? text : null;
    } catch (_) {
      return null;
    }
  }

  // 지금 내용 → 바로 앞 내용 → 가장 최근 자동 백업 순서로, 읽을 수 있는 것
  Future<String?> load() async {
    await _queue;
    final d = (await _dir()).path;
    final now = await _read(File('$d/data.json')) ?? await _read(File('$d/data.prev.json'));
    if (now != null) return now;
    for (final name in await autos()) {
      final text = await auto(name);
      if (text != null) return text;
    }
    return null;
  }

  Future<bool> save(String text) {
    final done = _queue.then((_) => _save(text));
    _queue = done.then((_) {});
    return done;
  }

  Future<bool> _save(String text) async {
    try {
      final d = (await _dir()).path;
      final data = File('$d/data.json');
      final tmp = File('$d/data.tmp.json');
      await tmp.writeAsString(text, flush: true);
      if (await _read(data) != null) {
        await _keepDay(d, data);
        await data.rename('$d/data.prev.json');
      }
      await tmp.rename(data.path);
      return true;
    } catch (_) {
      return false;
    }
  }

  Future<void> _keepDay(String d, File data) async {
    try {
      final n = DateTime.now();
      final day = '${n.year}-${n.month.toString().padLeft(2, '0')}-${n.day.toString().padLeft(2, '0')}';
      final f = File('$d/auto/$day.json');
      if (await f.exists()) return;
      await f.parent.create(recursive: true);
      await data.copy(f.path);
      for (final old in (await autos()).skip(keepDays)) {
        await File('$d/auto/$old.json').delete();
      }
    } catch (_) {}
  }

  Future<List<String>> autos() async {
    try {
      final dir = Directory('${(await _dir()).path}/auto');
      if (!await dir.exists()) return [];
      final names = <String>[];
      await for (final f in dir.list()) {
        final m = RegExp(r'(\d{4}-\d{2}-\d{2})\.json$').firstMatch(f.path);
        if (m != null) names.add(m.group(1)!);
      }
      names.sort((a, b) => b.compareTo(a));
      return names;
    } catch (_) {
      return [];
    }
  }

  Future<String?> auto(String name) async {
    if (!RegExp(r'^\d{4}-\d{2}-\d{2}$').hasMatch(name)) return null;
    return _read(File('${(await _dir()).path}/auto/$name.json'));
  }
}

class PartsApp extends StatelessWidget {
  const PartsApp({super.key});

  @override
  Widget build(BuildContext context) => MaterialApp(
        title: '부품 위치',
        debugShowCheckedModeBanner: false,
        theme: ThemeData(useMaterial3: true, brightness: Brightness.light),
        darkTheme: ThemeData(useMaterial3: true, brightness: Brightness.dark),
        home: const Home(),
      );
}

class Home extends StatefulWidget {
  const Home({super.key});

  @override
  State<Home> createState() => _HomeState();
}

class _HomeState extends State<Home> {
  final Store store = Store();
  late final WebViewController web;

  @override
  void initState() {
    super.initState();
    final dark = WidgetsBinding.instance.platformDispatcher.platformBrightness == Brightness.dark;
    web = WebViewController()
      ..setJavaScriptMode(JavaScriptMode.unrestricted)
      ..setBackgroundColor(dark ? darkBg : lightBg)
      ..setNavigationDelegate(NavigationDelegate(
        // 앱 안의 화면만 열고 밖으로는 나가지 않음
        onNavigationRequest: (r) =>
            r.url.startsWith('file:///android_asset/') ? NavigationDecision.navigate : NavigationDecision.prevent,
      ))
      ..addJavaScriptChannel('PartsApp', onMessageReceived: (m) => onMessage(m.message));
    final platform = web.platform;
    if (platform is AndroidWebViewController) {
      platform.setOnShowFileSelector((_) => pickFile());
      platform.setTextZoom(100);
    }
    web.loadFlutterAsset('assets/index.html');
  }

  Future<void> call(String fn, List<Object?> args) async {
    try {
      await web.runJavaScript('window.$fn(${args.map(jsonEncode).join(',')})');
    } catch (_) {}
  }

  // 화면 → 앱
  Future<void> onMessage(String text) async {
    if (text == 'load') {
      String? saved;
      try {
        saved = await store.load();
      } catch (_) {}
      return call('partsLoad', [saved]);
    }
    if (text.startsWith('save:')) {
      return call('partsSaved', [await store.save(text.substring(5))]);
    }
    if (text == 'autos') return call('partsAutos', [await store.autos()]);
    if (text.startsWith('auto:')) {
      final name = text.substring(5);
      return call('partsAuto', [name, await store.auto(name)]);
    }
    if (text.startsWith('backup:')) return share(text.substring(7));
  }

  // 백업 파일을 공유 창으로 (내 파일 · 드라이브 · 카톡 등)
  Future<void> share(String text) async {
    final newline = text.indexOf('\n');
    if (newline < 0) return;
    final name = text.substring(0, newline).replaceAll(RegExp(r'[\\/:*?"<>|]'), '_');
    try {
      final file = File('${(await getTemporaryDirectory()).path}/$name');
      await file.writeAsString(text.substring(newline + 1), flush: true);
      final r = await Share.shareXFiles([XFile(file.path, mimeType: 'application/json')], subject: name);
      await call('partsBacked', [r.status == ShareResultStatus.success]);
    } catch (_) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('백업 파일을 만들지 못했어요')));
    }
  }

  Future<List<String>> pickFile() async {
    try {
      final uri = await picker.invokeMethod<String>('pick');
      return uri == null ? [] : [uri];
    } catch (_) {
      return [];
    }
  }

  Future<void> onBack() async {
    try {
      final handled = await web.runJavaScriptReturningResult('window.partsBack()');
      if (handled == true || handled.toString() == 'true') return;
    } catch (_) {}
    await SystemNavigator.pop();
  }

  @override
  Widget build(BuildContext context) {
    final dark = MediaQuery.platformBrightnessOf(context) == Brightness.dark;
    final bg = dark ? darkBg : lightBg;
    final icons = dark ? Brightness.light : Brightness.dark;
    return AnnotatedRegion<SystemUiOverlayStyle>(
      value: SystemUiOverlayStyle(
        statusBarColor: bg,
        statusBarIconBrightness: icons,
        systemNavigationBarColor: bg,
        systemNavigationBarIconBrightness: icons,
      ),
      child: PopScope(
        canPop: false,
        onPopInvokedWithResult: (didPop, _) {
          if (!didPop) onBack();
        },
        child: Scaffold(backgroundColor: bg, body: SafeArea(child: WebViewWidget(controller: web))),
      ),
    );
  }
}
