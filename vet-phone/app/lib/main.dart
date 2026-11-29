import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:url_launcher/url_launcher.dart';
import 'package:webview_flutter/webview_flutter.dart';
import 'package:webview_flutter_android/webview_flutter_android.dart';

/// 웹앱 공유 주소. 소유자가 claude.ai에서 [모든 기기에 반영]을 누르면
/// 이 주소의 내용이 바뀌고, 앱도 다음에 열 때 같은 내용을 보여준다.
const appUrl = 'https://claude.ai/artifact/3dxw3rrgSeQcfue8V8paTg';

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  runApp(const VetPhoneApp());
}

class VetPhoneApp extends StatelessWidget {
  const VetPhoneApp({super.key});

  @override
  Widget build(BuildContext context) => MaterialApp(
        title: '전화응대 도우미',
        debugShowCheckedModeBanner: false,
        theme: ThemeData(
          useMaterial3: true,
          colorSchemeSeed: const Color(0xFF0F8B7D),
        ),
        home: const WebHome(),
      );
}

class WebHome extends StatefulWidget {
  const WebHome({super.key});

  @override
  State<WebHome> createState() => _WebHomeState();
}

class _WebHomeState extends State<WebHome> {
  late final WebViewController _controller;
  int _progress = 0;
  bool _failed = false;

  static const _inApp = {'http', 'https', 'about', 'data', 'blob', 'javascript'};

  @override
  void initState() {
    super.initState();
    _controller = WebViewController()
      ..setJavaScriptMode(JavaScriptMode.unrestricted)
      ..setBackgroundColor(const Color(0xFFF5F7F8))
      ..setNavigationDelegate(NavigationDelegate(
        onProgress: (p) => setState(() => _progress = p),
        onPageStarted: (_) => setState(() => _failed = false),
        onWebResourceError: (e) {
          if (e.isForMainFrame ?? true) setState(() => _failed = true);
        },
        onNavigationRequest: (req) {
          // 페이지 안쪽 프레임(웹앱 본체)은 그대로 연다
          if (!req.isMainFrame) return NavigationDecision.navigate;
          final uri = Uri.tryParse(req.url);
          if (uri == null) return NavigationDecision.prevent;
          final host = uri.host;
          final keep = !_inApp.contains(uri.scheme)
              ? false
              : (uri.scheme != 'http' && uri.scheme != 'https') ||
                  host == 'claude.ai' ||
                  host.endsWith('.claude.ai') ||
                  host.endsWith('.anthropic.com');
          if (keep) return NavigationDecision.navigate;
          // 국가동물보호정보시스템 같은 외부 링크, 전화번호 등은 기본 앱으로
          launchUrl(uri, mode: LaunchMode.externalApplication);
          return NavigationDecision.prevent;
        },
      ));

    // 웹앱 본체가 다른 주소의 프레임 안에서 돌아가므로 제3자 쿠키 허용
    final platform = _controller.platform;
    final cookies = WebViewCookieManager().platform;
    if (platform is AndroidWebViewController &&
        cookies is AndroidWebViewCookieManager) {
      cookies.setAcceptThirdPartyCookies(platform, true);
    }

    _controller.loadRequest(Uri.parse(appUrl));
  }

  Future<void> _back() async {
    if (await _controller.canGoBack()) {
      await _controller.goBack();
    } else {
      await SystemNavigator.pop();
    }
  }

  @override
  Widget build(BuildContext context) {
    return PopScope(
      canPop: false,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop) _back();
      },
      child: Scaffold(
        body: SafeArea(
          child: Stack(
            children: [
              WebViewWidget(controller: _controller),
              if (_progress < 100)
                LinearProgressIndicator(value: _progress / 100),
              if (_failed)
                Container(
                  color: const Color(0xFFF5F7F8),
                  alignment: Alignment.center,
                  padding: const EdgeInsets.all(24),
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      const Text('🐾', style: TextStyle(fontSize: 40)),
                      const SizedBox(height: 12),
                      const Text(
                        '페이지를 열지 못했어요.\n인터넷 연결을 확인해 주세요.',
                        textAlign: TextAlign.center,
                        style: TextStyle(fontSize: 16),
                      ),
                      const SizedBox(height: 16),
                      FilledButton(
                        onPressed: () => _controller.reload(),
                        child: const Text('다시 시도'),
                      ),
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
