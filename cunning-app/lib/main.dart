import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';
import 'package:path_provider/path_provider.dart';

import 'background.dart';
import 'pages.dart';
import 'server.dart';
import 'store.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  final dir = await getApplicationDocumentsDirectory();
  final store = await Store.open(dir.path);
  await store.cleanUp();
  runApp(CunningApp(store: store, server: Server(store)));
  try {
    await scheduleBackground();
  } catch (_) {
    // 예약에 실패해도 앱을 열 때마다 점검하므로 백업은 된다.
  }
}

class CunningApp extends StatelessWidget {
  const CunningApp({
    super.key,
    required this.store,
    required this.server,
    this.fontFamily,
    this.autoCheck = true,
  });

  final Store store;
  final Server server;
  final String? fontFamily;
  final bool autoCheck;

  /// 종이 같은 아이보리와 회갈색. 눈이 편하도록 채도와 대비를 낮췄다.
  ThemeData _theme(Brightness b) {
    final light = b == Brightness.light;
    final scheme =
        ColorScheme.fromSeed(
          seedColor: const Color(0xFF6B6255),
          brightness: b,
          dynamicSchemeVariant: DynamicSchemeVariant.neutral,
        ).copyWith(
          primary: light ? const Color(0xFF5E5649) : const Color(0xFFD6CCBA),
          onPrimary: light ? const Color(0xFFFFFDF8) : const Color(0xFF332E26),
          // 카테고리 폴더
          tertiary: light ? const Color(0xFFC2A24A) : const Color(0xFFD9BF73),
          surface: light ? const Color(0xFFFAF7F0) : const Color(0xFF1F1D1A),
          surfaceContainer: light
              ? const Color(0xFFEFEAE0)
              : const Color(0xFF2A2723),
          onSurface: light ? const Color(0xFF37332D) : const Color(0xFFE6E0D6),
          onSurfaceVariant: light
              ? const Color(0xFF6B655B)
              : const Color(0xFFB9B2A6),
          outline: light ? const Color(0xFF9A9284) : const Color(0xFF7D766B),
          outlineVariant: light
              ? const Color(0xFFDDD6C9)
              : const Color(0xFF45413A),
        );
    return ThemeData(colorScheme: scheme, fontFamily: fontFamily);
  }

  @override
  Widget build(BuildContext context) => MaterialApp(
    title: '컨닝페이퍼',
    debugShowCheckedModeBanner: false,
    theme: _theme(Brightness.light),
    darkTheme: _theme(Brightness.dark),
    locale: const Locale('ko'),
    supportedLocales: const [Locale('ko')],
    localizationsDelegates: GlobalMaterialLocalizations.delegates,
    home: Shell(store: store, server: server, autoCheck: autoCheck),
  );
}

/// 모든 화면을 위에 띄우고 검색창을 맨 아래에 고정한다.
class Shell extends StatefulWidget {
  const Shell({
    super.key,
    required this.store,
    required this.server,
    required this.autoCheck,
  });

  final Store store;
  final Server server;
  final bool autoCheck;

  @override
  State<Shell> createState() => ShellState();
}

class ShellState extends State<Shell> with WidgetsBindingObserver {
  final _nav = GlobalKey<NavigatorState>();
  final _query = TextEditingController();
  final _focus = FocusNode();
  bool _showResults = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _focus.addListener(() {
      if (_focus.hasFocus && _query.text.trim().isNotEmpty) {
        setState(() => _showResults = true);
      }
    });
    _check();
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _query.dispose();
    _focus.dispose();
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) _check();
  }

  Future<void> _check() async {
    if (!widget.autoCheck) return;
    try {
      await showNotice(await widget.server.tick());
    } catch (_) {
      // 다음에 다시 점검한다.
    }
  }

  Future<void> _openHit(Node n) async {
    final query = _query.text;
    _focus.unfocus();
    setState(() => _showResults = false);
    if (n.isFolder) {
      openFolder(_nav.currentState!, widget.store, widget.server, n);
      return;
    }
    await _nav.currentState!.push(
      MaterialPageRoute<void>(
        builder: (_) =>
            MemoPage(store: widget.store, server: widget.server, memo: n),
      ),
    );
    // 메모를 보고 뒤로 오면 검색 결과로 돌아온다.
    if (mounted && _query.text == query && query.trim().isNotEmpty) {
      setState(() => _showResults = true);
    }
  }

  void _clear() {
    _query.clear();
    setState(() => _showResults = false);
  }

  Future<void> _back() async {
    if (_showResults) {
      _focus.unfocus();
      return _clear();
    }
    if (await _nav.currentState!.maybePop()) return;
    await SystemNavigator.pop();
  }

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return PopScope(
      canPop: false,
      onPopInvokedWithResult: (did, _) {
        if (!did) _back();
      },
      child: Scaffold(
        body: Column(
          children: [
            Expanded(
              // 이 Scaffold 안쪽의 context를 써야 한다. 바깥 context에는 키보드 높이가
              // 남아 있어서 안쪽 화면이 키보드만큼 한 번 더 줄어든다.
              child: Builder(
                builder: (context) => MediaQuery.removePadding(
                  context: context,
                  removeBottom: true,
                  child: Stack(
                    children: [
                      Navigator(
                        key: _nav,
                        onGenerateRoute: (_) => MaterialPageRoute<void>(
                          builder: (_) => FolderPage(
                            store: widget.store,
                            server: widget.server,
                          ),
                        ),
                      ),
                      if (_showResults)
                        Positioned.fill(
                          child: SearchResults(
                            store: widget.store,
                            query: _query.text,
                            onOpen: _openHit,
                            onOpenFolder: (n) {
                              _focus.unfocus();
                              setState(() => _showResults = false);
                              openFolder(
                                _nav.currentState!,
                                widget.store,
                                widget.server,
                                n,
                              );
                            },
                          ),
                        ),
                    ],
                  ),
                ),
              ),
            ),
            Material(
              color: scheme.surfaceContainer,
              child: SafeArea(
                top: false,
                child: Padding(
                  padding: const EdgeInsets.fromLTRB(12, 8, 12, 8),
                  child: TextField(
                    key: const Key('search'),
                    controller: _query,
                    focusNode: _focus,
                    textInputAction: TextInputAction.search,
                    onChanged: (v) =>
                        setState(() => _showResults = v.trim().isNotEmpty),
                    decoration: InputDecoration(
                      hintText: '검색',
                      prefixIcon: const Icon(Icons.search),
                      suffixIcon: _query.text.isEmpty
                          ? null
                          : IconButton(
                              tooltip: '검색어 지우기',
                              icon: const Icon(Icons.close),
                              onPressed: _clear,
                            ),
                      filled: true,
                      fillColor: scheme.surface,
                      isDense: true,
                      border: OutlineInputBorder(
                        borderRadius: BorderRadius.circular(12),
                        borderSide: BorderSide(color: scheme.outline),
                      ),
                    ),
                  ),
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

class SearchResults extends StatelessWidget {
  const SearchResults({
    super.key,
    required this.store,
    required this.query,
    required this.onOpen,
    required this.onOpenFolder,
  });

  final Store store;
  final String query;
  final void Function(Node) onOpen;
  final void Function(Node) onOpenFolder;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Material(
      child: SafeArea(
        bottom: false,
        child: ListenableBuilder(
          listenable: store,
          builder: (context, _) {
            final hits = store.search(query);
            if (hits.isEmpty) {
              return Center(child: Text('‘${query.trim()}’ 검색 결과가 없어요'));
            }
            return ListView.separated(
              itemCount: hits.length,
              separatorBuilder: (_, _) => const Divider(height: 1),
              itemBuilder: (context, i) {
                final n = hits[i].node;
                final parent = store.node(n.parentId);
                return InkWell(
                  onTap: () => onOpen(n),
                  child: Padding(
                    padding: const EdgeInsets.fromLTRB(16, 12, 16, 12),
                    child: Row(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        NodeMark(n),
                        const SizedBox(width: 16),
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Text(n.title, style: theme.textTheme.titleMedium),
                              InkWell(
                                onTap: parent == null
                                    ? null
                                    : () => onOpenFolder(parent),
                                child: Padding(
                                  padding: const EdgeInsets.symmetric(
                                    vertical: 4,
                                  ),
                                  child: Text(
                                    store.pathText(n),
                                    style: theme.textTheme.bodyMedium?.copyWith(
                                      color: theme.colorScheme.primary,
                                    ),
                                  ),
                                ),
                              ),
                              if (hits[i].snippet.isNotEmpty)
                                Text(
                                  hits[i].snippet,
                                  maxLines: 2,
                                  overflow: TextOverflow.ellipsis,
                                  style: theme.textTheme.bodyMedium?.copyWith(
                                    color: theme.colorScheme.onSurfaceVariant,
                                  ),
                                ),
                            ],
                          ),
                        ),
                        if (n.photos.isNotEmpty) ...[
                          const SizedBox(width: 12),
                          PhotoThumb(store: store, node: n),
                        ],
                      ],
                    ),
                  ),
                );
              },
            );
          },
        ),
      ),
    );
  }
}
