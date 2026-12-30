import 'dart:async';

import 'package:flutter/services.dart';
import 'package:image_picker/image_picker.dart';
import 'package:material_ui/material_ui.dart';

import 'backup_page.dart';
import 'format.dart';
import 'server.dart';
import 'store.dart';

void toast(BuildContext context, String text, {SnackBarAction? action}) {
  ScaffoldMessenger.of(context)
    ..hideCurrentSnackBar()
    ..showSnackBar(
      SnackBar(
        content: Text(text),
        action: action,
        persist: false,
        behavior: SnackBarBehavior.floating,
        margin: const EdgeInsets.fromLTRB(12, 0, 12, 84),
      ),
    );
}

Future<bool> confirm(
  BuildContext context,
  String title,
  String body,
  String yes,
) async =>
    await showDialog<bool>(
      context: context,
      builder: (c) => AlertDialog(
        title: Text(title),
        content: Text(body),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(c, false),
            child: const Text('취소'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(c, true),
            child: Text(yes),
          ),
        ],
      ),
    ) ??
    false;

Future<String?> askName(
  BuildContext context,
  String title, [
  String value = '',
]) => showDialog<String>(
  context: context,
  builder: (_) => _NameDialog(title: title, value: value),
);

class _NameDialog extends StatefulWidget {
  const _NameDialog({required this.title, required this.value});
  final String title;
  final String value;
  @override
  State<_NameDialog> createState() => _NameDialogState();
}

class _NameDialogState extends State<_NameDialog> {
  late final _c = TextEditingController(text: widget.value);

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  void _done() {
    final v = _c.text.trim();
    if (v.isNotEmpty) Navigator.pop(context, v);
  }

  @override
  Widget build(BuildContext context) => AlertDialog(
    title: Text(widget.title),
    content: TextField(
      controller: _c,
      autofocus: true,
      onSubmitted: (_) => _done(),
      decoration: const InputDecoration(labelText: '이름'),
    ),
    actions: [
      TextButton(
        onPressed: () => Navigator.pop(context),
        child: const Text('취소'),
      ),
      FilledButton(onPressed: _done, child: const Text('저장')),
    ],
  );
}

/// 첫 화면부터 [target]까지 차례로 쌓아서, 뒤로 가면 상위 카테고리가 나오게 한다.
void openFolder(NavigatorState nav, Store store, Server server, Node? target) {
  nav.popUntil((r) => r.isFirst);
  if (target == null) return;
  for (final n in store.pathOf(target)) {
    nav.push(
      PageRouteBuilder<void>(
        transitionDuration: Duration.zero,
        pageBuilder: (_, _, _) =>
            FolderPage(store: store, server: server, folder: n),
      ),
    );
  }
}

Future<void> moveNode(BuildContext context, Store store, Node n) async {
  final picked = await showDialog<(String?,)>(
    context: context,
    builder: (_) => _MoveDialog(store: store, node: n),
  );
  if (picked == null) return;
  await store.move(n, picked.$1);
  if (context.mounted) {
    final to = store.node(picked.$1);
    toast(context, '‘${to?.title ?? '처음'}’으로 옮겼어요');
  }
}

class _MoveDialog extends StatelessWidget {
  const _MoveDialog({required this.store, required this.node});
  final Store store;
  final Node node;

  @override
  Widget build(BuildContext context) {
    final rows = <(Node?, int)>[(null, 0)];
    void walk(String? id, int depth) {
      for (final f in store.children(id).where((n) => n.isFolder)) {
        if (f.id == node.id) continue;
        rows.add((f, depth));
        walk(f.id, depth + 1);
      }
    }

    walk(null, 1);
    return AlertDialog(
      title: const Text('어디로 옮길까요?'),
      contentPadding: const EdgeInsets.symmetric(vertical: 12),
      content: SizedBox(
        width: double.maxFinite,
        child: ListView(
          shrinkWrap: true,
          children: [
            for (final (f, depth) in rows)
              ListTile(
                contentPadding: EdgeInsets.only(
                  left: 24 + 16.0 * depth.clamp(0, 8),
                  right: 16,
                ),
                leading: Icon(f == null ? Icons.home : Icons.folder),
                title: Text(f?.title ?? '처음'),
                enabled: f?.id != node.parentId,
                onTap: () => Navigator.pop(context, (f?.id,)),
              ),
          ],
        ),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: const Text('취소'),
        ),
      ],
    );
  }
}

Future<bool> trashWithUndo(BuildContext context, Store store, Node n) async {
  final inside = store.descendants(n).length;
  if (inside > 0 &&
      !await confirm(
        context,
        '‘${n.title}’ 카테고리를 지울까요?',
        '안에 든 $inside개도 함께 휴지통으로 가요. $trashDays일 안에는 되돌릴 수 있어요.',
        '지우기',
      )) {
    return false;
  }
  await store.trashNode(n);
  if (context.mounted) {
    toast(
      context,
      '휴지통으로 옮겼어요',
      action: SnackBarAction(label: '되돌리기', onPressed: () => store.restore(n)),
    );
  }
  return true;
}

/// 목록 맨 앞의 표시. 카테고리는 폴더, 메모는 점 하나.
class NodeMark extends StatelessWidget {
  const NodeMark(this.node, {super.key});
  final Node node;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    return SizedBox.square(
      dimension: 24,
      child: node.isFolder
          ? Icon(Icons.folder, color: scheme.tertiary)
          : Icon(Icons.circle, size: 8, color: scheme.onSurfaceVariant),
    );
  }
}

/// 메모의 첫 사진 미리보기. 여러 장이면 장수를 함께 보여준다.
class PhotoThumb extends StatelessWidget {
  const PhotoThumb({super.key, required this.store, required this.node});
  final Store store;
  final Node node;

  @override
  Widget build(BuildContext context) => Semantics(
    label: '사진 ${node.photos.length}장',
    child: ClipRRect(
      borderRadius: BorderRadius.circular(8),
      child: SizedBox.square(
        dimension: 52,
        child: Stack(
          fit: StackFit.expand,
          children: [
            Image.file(
              store.photoFile(node.photos.first),
              fit: BoxFit.cover,
              cacheWidth: 240,
              errorBuilder: (_, _, _) =>
                  const Icon(Icons.broken_image_outlined),
            ),
            if (node.photos.length > 1)
              Align(
                alignment: Alignment.bottomRight,
                child: Container(
                  color: Colors.black54,
                  padding: const EdgeInsets.symmetric(
                    horizontal: 5,
                    vertical: 1,
                  ),
                  child: ExcludeSemantics(
                    child: Text(
                      '${node.photos.length}',
                      textScaler: TextScaler.noScaling,
                      style: const TextStyle(color: Colors.white, fontSize: 12),
                    ),
                  ),
                ),
              ),
          ],
        ),
      ),
    ),
  );
}

class Breadcrumbs extends StatelessWidget {
  const Breadcrumbs({
    super.key,
    required this.store,
    required this.server,
    required this.path,
  });
  final Store store;
  final Server server;
  final List<Node> path;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    Widget crumb(String label, Node? n) => InkWell(
      onTap: () => openFolder(Navigator.of(context), store, server, n),
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 4, vertical: 12),
        child: Text(label, style: TextStyle(color: scheme.primary)),
      ),
    );
    return Align(
      alignment: Alignment.centerLeft,
      child: SingleChildScrollView(
        scrollDirection: Axis.horizontal,
        reverse: true,
        padding: const EdgeInsets.symmetric(horizontal: 12),
        child: Row(
          children: [
            crumb('처음', null),
            for (final n in path) ...[
              Icon(
                Icons.chevron_right,
                size: 18,
                color: scheme.onSurfaceVariant,
              ),
              crumb(n.title, n),
            ],
          ],
        ),
      ),
    );
  }
}

class FolderPage extends StatelessWidget {
  const FolderPage({
    super.key,
    required this.store,
    required this.server,
    this.folder,
  });

  final Store store;
  final Server server;
  final Node? folder;

  Future<void> _addFolder(BuildContext context) async {
    final name = await askName(context, '새 카테고리');
    if (name != null) {
      await store.add(isFolder: true, title: name, parentId: folder?.id);
    }
  }

  void _addMemo(BuildContext context) => Navigator.push(
    context,
    MaterialPageRoute<void>(
      builder: (_) =>
          MemoPage(store: store, server: server, parentId: folder?.id),
    ),
  );

  void _open(BuildContext context, Node n) => Navigator.push(
    context,
    MaterialPageRoute<void>(
      builder: (_) => n.isFolder
          ? FolderPage(store: store, server: server, folder: n)
          : MemoPage(store: store, server: server, memo: n),
    ),
  );

  Future<void> _menu(BuildContext context, Node n, String action) async {
    switch (action) {
      case 'rename':
        final name = await askName(context, '이름 바꾸기', n.title);
        if (name != null) {
          n.title = name;
          await store.save(n);
        }
      case 'move':
        await moveNode(context, store, n);
      case 'share':
        await shareBackup(context, store, root: n);
      case 'delete':
        await trashWithUndo(context, store, n);
    }
  }

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: store,
    builder: (context, _) {
      final f = folder == null ? null : store.node(folder!.id);
      if (folder != null && (f == null || f.inTrash)) {
        return Scaffold(
          appBar: AppBar(),
          body: const Center(child: Text('지워진 카테고리예요')),
        );
      }
      final items = store.children(f?.id);
      final scheme = Theme.of(context).colorScheme;
      return Scaffold(
        appBar: AppBar(
          title: Text(f?.title ?? '컨닝페이퍼'),
          actions: [
            if (f == null)
              IconButton(
                tooltip: '백업과 휴지통',
                icon: const Icon(Icons.settings_outlined),
                onPressed: () => Navigator.push(
                  context,
                  MaterialPageRoute<void>(
                    builder: (_) => BackupPage(store: store, server: server),
                  ),
                ),
              ),
          ],
        ),
        body: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            if (f != null)
              Breadcrumbs(store: store, server: server, path: store.pathOf(f)),
            Expanded(
              child: items.isEmpty
                  ? Center(
                      child: Padding(
                        padding: const EdgeInsets.all(32),
                        child: Text(
                          f == null
                              ? '아래 버튼으로 첫 카테고리를 만들어 보세요.\n예: 혈액검사, 약물, 수술 준비'
                              : '아직 비어 있어요.\n카테고리나 메모를 추가해 보세요.',
                          textAlign: TextAlign.center,
                          style: TextStyle(color: scheme.onSurfaceVariant),
                        ),
                      ),
                    )
                  : ReorderableListView.builder(
                      itemCount: items.length,
                      onReorderItem: (from, to) {
                        final ids = items.map((n) => n.id).toList();
                        ids.insert(to, ids.removeAt(from));
                        store.reorder(f?.id, ids);
                      },
                      itemBuilder: (context, i) {
                        final n = items[i];
                        final count = n.isFolder
                            ? store.children(n.id).length
                            : 0;
                        final sub = n.isFolder
                            ? '$count개'
                            : (plainLines(n.body).firstOrNull ?? '');
                        return ListTile(
                          key: ValueKey(n.id),
                          leading: NodeMark(n),
                          title: Text(n.title),
                          subtitle: sub.isEmpty
                              ? null
                              : Text(
                                  sub,
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                ),
                          onTap: () => _open(context, n),
                          trailing: Row(
                            mainAxisSize: MainAxisSize.min,
                            children: [
                              if (n.photos.isNotEmpty)
                                PhotoThumb(store: store, node: n),
                              PopupMenuButton<String>(
                                tooltip: '${n.title} 메뉴',
                                onSelected: (a) => _menu(context, n, a),
                                itemBuilder: (_) => [
                                  const PopupMenuItem(
                                    value: 'rename',
                                    child: Text('이름 바꾸기'),
                                  ),
                                  const PopupMenuItem(
                                    value: 'move',
                                    child: Text('옮기기'),
                                  ),
                                  const PopupMenuItem(
                                    value: 'share',
                                    child: Text('파일로 공유'),
                                  ),
                                  const PopupMenuItem(
                                    value: 'delete',
                                    child: Text('지우기'),
                                  ),
                                ],
                              ),
                            ],
                          ),
                        );
                      },
                    ),
            ),
            Padding(
              padding: const EdgeInsets.fromLTRB(12, 8, 12, 8),
              child: Row(
                children: [
                  Expanded(
                    child: OutlinedButton.icon(
                      onPressed: () => _addFolder(context),
                      icon: const Icon(Icons.create_new_folder_outlined),
                      label: const Text('카테고리'),
                    ),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: FilledButton.icon(
                      onPressed: () => _addMemo(context),
                      icon: const Icon(Icons.edit_note),
                      label: const Text('메모'),
                    ),
                  ),
                ],
              ),
            ),
          ],
        ),
      );
    },
  );
}

/// 메모 보기와 쓰기. 쓰는 동안 자동으로 저장된다.
class MemoPage extends StatefulWidget {
  const MemoPage({
    super.key,
    required this.store,
    required this.server,
    this.memo,
    this.parentId,
  });

  final Store store;
  final Server server;
  final Node? memo;
  final String? parentId;

  @override
  State<MemoPage> createState() => _MemoPageState();
}

class _MemoPageState extends State<MemoPage> with WidgetsBindingObserver {
  late Node? _memo = widget.memo;
  late bool _editing = widget.memo == null;
  late final _title = TextEditingController(text: _memo?.title);
  late final _alias = TextEditingController(text: _memo?.alias);
  late final _body = FormattedController(text: _memo?.body);
  final _bodyFocus = FocusNode();
  late List<String> _photos = [...?_memo?.photos];
  Timer? _timer;
  Future<void> _saving = Future.value();
  bool _addingPhoto = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _flush();
    _title.dispose();
    _alias.dispose();
    _body.dispose();
    _bodyFocus.dispose();
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state != AppLifecycleState.resumed) _flush();
  }

  void _changed() {
    _timer?.cancel();
    _timer = Timer(const Duration(milliseconds: 600), _flush);
  }

  /// 저장을 차례대로 한다. 새 메모가 두 번 만들어지지 않게 하기 위해서다.
  Future<void> _flush() {
    _timer?.cancel();
    final title = _title.text.trim();
    final alias = _alias.text.trim();
    final body = _body.text.trimRight();
    final photos = [..._photos];
    return _saving = _saving.then((_) async {
      final m = _memo;
      if (m == null) {
        if (title.isEmpty && alias.isEmpty && body.isEmpty && photos.isEmpty) {
          return;
        }
        _memo = await widget.store.add(
          isFolder: false,
          title: _titleOr(title, body),
          parentId: widget.parentId,
          body: body,
          alias: alias,
          photos: photos,
        );
        return;
      }
      final t = _titleOr(title, body);
      if (m.title == t &&
          m.alias == alias &&
          m.body == body &&
          m.photos.join() == photos.join()) {
        return;
      }
      m
        ..title = t
        ..alias = alias
        ..body = body
        ..photos = photos;
      await widget.store.save(m);
    });
  }

  String _titleOr(String title, String body) {
    if (title.isNotEmpty) return title;
    final first = plainLines(body).firstOrNull ?? '';
    if (first.isEmpty) return '제목 없음';
    return first.length > 30 ? first.substring(0, 30) : first;
  }

  void _format(LineKind kind) {
    _body.value = applyKind(_body.value, kind);
    _bodyFocus.requestFocus();
    _changed();
  }

  Future<void> _done() async {
    FocusScope.of(context).unfocus();
    await _flush();
    if (!mounted) return;
    if (_memo == null) {
      Navigator.pop(context);
      return;
    }
    _title.text = _memo!.title;
    setState(() => _editing = false);
  }

  Future<void> _addPhotos(ImageSource source) async {
    final picker = ImagePicker();
    setState(() => _addingPhoto = true);
    try {
      final files = source == ImageSource.camera
          ? [
              ?await picker.pickImage(
                source: source,
                maxWidth: 2000,
                maxHeight: 2000,
                imageQuality: 90,
              ),
            ]
          : await picker.pickMultiImage(
              maxWidth: 2000,
              maxHeight: 2000,
              imageQuality: 90,
            );
      for (final f in files) {
        final name = await widget.store.addPhoto(await f.readAsBytes());
        if (!mounted) return;
        if (!_photos.contains(name)) {
          setState(() => _photos = [..._photos, name]);
        }
        await _flush();
      }
    } catch (_) {
      if (mounted) toast(context, '사진을 넣지 못했어요. 다른 사진으로 다시 해보세요');
    } finally {
      if (mounted) setState(() => _addingPhoto = false);
    }
  }

  Future<void> _delete() async {
    await _flush();
    if (!mounted) return;
    final m = _memo;
    if (m != null) await trashWithUndo(context, widget.store, m);
    if (mounted) Navigator.pop(context);
  }

  Widget _photoGrid({required bool editing}) => Wrap(
    spacing: 8,
    runSpacing: 8,
    children: [
      for (final (i, name) in _photos.indexed)
        Stack(
          children: [
            Semantics(
              button: true,
              label: '사진 ${i + 1} 크게 보기',
              child: GestureDetector(
                onTap: () => Navigator.push(
                  context,
                  MaterialPageRoute<void>(
                    builder: (_) => PhotoPage(
                      store: widget.store,
                      photos: _photos,
                      index: i,
                    ),
                  ),
                ),
                child: ClipRRect(
                  borderRadius: BorderRadius.circular(8),
                  child: Image.file(
                    widget.store.photoFile(name),
                    width: 104,
                    height: 104,
                    fit: BoxFit.cover,
                    cacheWidth: 320,
                    errorBuilder: (_, _, _) => const SizedBox(
                      width: 104,
                      height: 104,
                      child: Icon(Icons.broken_image_outlined),
                    ),
                  ),
                ),
              ),
            ),
            if (editing)
              Positioned(
                top: 0,
                right: 0,
                child: IconButton.filledTonal(
                  tooltip: '사진 ${i + 1} 빼기',
                  iconSize: 18,
                  icon: const Icon(Icons.close),
                  onPressed: () {
                    setState(
                      () => _photos = [
                        for (final x in _photos)
                          if (x != name) x,
                      ],
                    );
                    _flush();
                  },
                ),
              ),
          ],
        ),
    ],
  );

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: widget.store,
    builder: (context, _) {
      final theme = Theme.of(context);
      final parent = widget.store.node(_memo?.parentId ?? widget.parentId);
      return Scaffold(
        appBar: AppBar(
          title: Text(
            _editing ? (widget.memo == null ? '새 메모' : '메모 고치기') : '메모',
          ),
          actions: [
            if (_editing)
              TextButton(onPressed: _done, child: const Text('완료'))
            else ...[
              IconButton(
                tooltip: '고치기',
                icon: const Icon(Icons.edit_outlined),
                onPressed: () => setState(() => _editing = true),
              ),
              PopupMenuButton<String>(
                tooltip: '메모 메뉴',
                onSelected: (a) => switch (a) {
                  'move' => moveNode(context, widget.store, _memo!),
                  'share' => shareBackup(context, widget.store, root: _memo),
                  'copy' => Clipboard.setData(ClipboardData(text: _body.text)),
                  _ => _delete(),
                },
                itemBuilder: (_) => const [
                  PopupMenuItem(value: 'copy', child: Text('내용 복사')),
                  PopupMenuItem(value: 'move', child: Text('옮기기')),
                  PopupMenuItem(value: 'share', child: Text('파일로 공유')),
                  PopupMenuItem(value: 'delete', child: Text('지우기')),
                ],
              ),
            ],
          ],
        ),
        body: Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Breadcrumbs(
              store: widget.store,
              server: widget.server,
              path: parent == null ? const [] : widget.store.pathOf(parent),
            ),
            Expanded(
              child: ListView(
                padding: const EdgeInsets.fromLTRB(16, 0, 16, 24),
                children: _editing ? _editor() : _reader(theme),
              ),
            ),
            if (_editing) FormatBar(onPick: _format),
          ],
        ),
      );
    },
  );

  List<Widget> _reader(ThemeData theme) => [
    SelectableText(_title.text, style: theme.textTheme.headlineSmall),
    if (_alias.text.trim().isNotEmpty)
      Padding(
        padding: const EdgeInsets.only(top: 4),
        child: Text(
          '별칭: ${_alias.text.trim()}',
          style: TextStyle(color: theme.colorScheme.onSurfaceVariant),
        ),
      ),
    const SizedBox(height: 16),
    if (_body.text.isNotEmpty) FormattedBody(_body.text),
    if (_photos.isNotEmpty) ...[
      const SizedBox(height: 16),
      _photoGrid(editing: false),
    ],
  ];

  List<Widget> _editor() => [
    TextField(
      key: const Key('title'),
      controller: _title,
      onChanged: (_) => _changed(),
      textInputAction: TextInputAction.next,
      decoration: const InputDecoration(labelText: '제목'),
    ),
    const SizedBox(height: 12),
    TextField(
      key: const Key('alias'),
      controller: _alias,
      onChanged: (_) => _changed(),
      textInputAction: TextInputAction.next,
      decoration: const InputDecoration(
        labelText: '별칭 (선택)',
        helperText: '이 단어로도 검색돼요. 쉼표로 구분 (예: 췌장염, 리파아제)',
      ),
    ),
    const SizedBox(height: 12),
    TextField(
      key: const Key('body'),
      controller: _body,
      focusNode: _bodyFocus,
      inputFormatters: const [ListContinuer()],
      onChanged: (_) => _changed(),
      minLines: 8,
      maxLines: null,
      keyboardType: TextInputType.multiline,
      decoration: const InputDecoration(
        labelText: '내용',
        alignLabelWithHint: true,
        border: OutlineInputBorder(),
      ),
    ),
    const SizedBox(height: 16),
    if (_photos.isNotEmpty) ...[
      _photoGrid(editing: true),
      const SizedBox(height: 12),
    ],
    Row(
      children: [
        OutlinedButton.icon(
          onPressed: _addingPhoto
              ? null
              : () => _addPhotos(ImageSource.gallery),
          icon: const Icon(Icons.photo_library_outlined),
          label: const Text('사진'),
        ),
        const SizedBox(width: 8),
        OutlinedButton.icon(
          onPressed: _addingPhoto ? null : () => _addPhotos(ImageSource.camera),
          icon: const Icon(Icons.photo_camera_outlined),
          label: const Text('촬영'),
        ),
        const SizedBox(width: 16),
        if (_addingPhoto)
          const SizedBox.square(
            dimension: 20,
            child: CircularProgressIndicator(strokeWidth: 2),
          ),
      ],
    ),
  ];
}

class PhotoPage extends StatelessWidget {
  const PhotoPage({
    super.key,
    required this.store,
    required this.photos,
    required this.index,
  });
  final Store store;
  final List<String> photos;
  final int index;

  @override
  Widget build(BuildContext context) => Scaffold(
    backgroundColor: Colors.black,
    appBar: AppBar(
      backgroundColor: Colors.black,
      foregroundColor: Colors.white,
    ),
    body: PageView(
      controller: PageController(initialPage: index),
      children: [
        for (final name in photos)
          InteractiveViewer(
            maxScale: 6,
            child: Center(child: Image.file(store.photoFile(name))),
          ),
      ],
    ),
  );
}
