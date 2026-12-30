import 'dart:async';
import 'dart:io';

import 'package:file_picker/file_picker.dart';
import 'package:http/http.dart' as http;
import 'package:material_ui/material_ui.dart';
import 'package:path/path.dart' as p;
import 'package:path_provider/path_provider.dart';
import 'package:share_plus/share_plus.dart';

import 'background.dart';
import 'file_backup.dart';
import 'pages.dart';
import 'server.dart';
import 'store.dart';

String friendly(Object e) => switch (e) {
  ServerError(:final message) => message,
  FormatException(:final message) => message,
  SocketException() || http.ClientException() || TimeoutException() =>
    '인터넷 연결을 확인하고 다시 해보세요',
  _ => '문제가 생겼어요. 다시 해보세요',
};

String _two(int n) => n.toString().padLeft(2, '0');
String when(DateTime t) =>
    '${t.year}년 ${t.month}월 ${t.day}일 ${_two(t.hour)}:${_two(t.minute)}';

Future<void> shareBackup(BuildContext context, Store store, {Node? root}) async {
  try {
    final dir = Directory(p.join((await getTemporaryDirectory()).path, 'share'));
    if (await dir.exists()) await dir.delete(recursive: true);
    await dir.create(recursive: true);
    final d = DateTime.now();
    final name = [
      '컨닝페이퍼',
      if (root != null) root.title.replaceAll(RegExp(r'[\\/:*?"<>|\s]+'), '_'),
      '${d.year}${_two(d.month)}${_two(d.day)}.zip',
    ].join('_');
    final f = await writeBackupFile(store, p.join(dir.path, name), root: root);
    await SharePlus.instance.share(
      ShareParams(files: [XFile(f.path, mimeType: 'application/zip')]),
    );
  } catch (e) {
    if (context.mounted) toast(context, friendly(e));
  }
}

class BackupPage extends StatefulWidget {
  const BackupPage({super.key, required this.store, required this.server});
  final Store store;
  final Server server;

  @override
  State<BackupPage> createState() => _BackupPageState();
}

class _BackupPageState extends State<BackupPage> {
  Store get store => widget.store;
  Server get server => widget.server;

  String? _email;
  int? _last;
  String? _error;
  bool _choose = false;
  bool _canUndo = false;
  String? _busy;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    final email = await server.signedIn ? await store.meta('email') : null;
    final last = int.tryParse(await store.meta('last_backup') ?? '');
    final error = await store.meta('last_error');
    final choose = await store.meta('needs_choice') != null;
    final undo = await undoFile(store).exists();
    if (!mounted) return;
    setState(() {
      _email = email;
      _last = last;
      _error = error;
      _choose = choose;
      _canUndo = undo;
    });
  }

  Future<void> _run(String label, Future<String?> Function() work) async {
    if (_busy != null) return;
    setState(() => _busy = label);
    String? message;
    try {
      message = await work();
    } on OtherBackupExists {
      message = '서버에 다른 백업이 있어요. 복원할지 새로 백업할지 골라주세요';
    } catch (e) {
      message = friendly(e);
    }
    await _load();
    if (!mounted) return;
    setState(() => _busy = null);
    if (message != null) toast(context, message);
  }

  Future<void> _backup({bool overwrite = false}) => _run('백업하는 중…', () async {
    await server.backup(overwriteOther: overwrite);
    await showNotice(Notice.clear);
    return '백업했어요';
  });

  Future<void> _overwrite() async {
    if (await confirm(
      context,
      '이 폰 내용으로 새로 백업할까요?',
      '서버에 있던 이전 백업은 사라지고 되돌릴 수 없어요.',
      '새로 백업',
    )) {
      await _backup(overwrite: true);
    }
  }

  Future<void> _restore() async {
    if (store.live.isNotEmpty &&
        !await confirm(
          context,
          '서버 백업으로 바꿀까요?',
          '이 폰의 메모가 서버 백업 내용으로 바뀌어요. 바꾸기 직전 내용은 되돌릴 수 있게 남겨둘게요.',
          '복원',
        )) {
      return;
    }
    await _run('복원하는 중…', () async => '메모 ${await server.restore()}개를 복원했어요');
  }

  Future<void> _account({required bool register}) async {
    final done = await showDialog<bool>(
      context: context,
      builder: (_) => _AccountDialog(server: server, register: register),
    );
    if (done != true) return;
    await askNotificationPermission();
    await _run('서버를 확인하는 중…', () async {
      final info = await server.info();
      if (await server.mustAsk(info)) {
        await store.setMeta('needs_choice', '1');
        return '서버에 백업이 있어요 (${when(info!.createdAt)})';
      }
      await server.backup();
      return '연결하고 첫 백업을 마쳤어요';
    });
  }

  Future<void> _import() async {
    final picked = await FilePicker.pickFile();
    if (picked == null || !mounted) return;
    var temp = '';
    var path = picked.path;
    List<Node>? nodes;
    await _run('파일을 읽는 중…', () async {
      if (path == null) {
        temp = p.join((await getTemporaryDirectory()).path, 'import.zip');
        final out = File(temp).openWrite();
        await out.addStream(picked.readAsByteStream());
        await out.close();
        path = temp;
      }
      nodes = await readBackupFile(store, path!);
      return null;
    });
    if (temp.isNotEmpty) await File(temp).delete();
    if (nodes == null || !mounted) return;
    final memos = nodes!.where((n) => !n.isFolder && !n.inTrash).length;
    final how = await showDialog<String>(
      context: context,
      builder: (c) => AlertDialog(
        title: Text('메모 $memos개가 들어 있어요'),
        content: const Text(
          '합치기: 내 메모는 그대로 두고 추가해요.\n\n'
          '전체 교체: 지금 메모를 모두 이 파일 내용으로 바꿔요. 폰을 바꿨을 때 쓰세요.',
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(c), child: const Text('취소')),
          TextButton(
            onPressed: () => Navigator.pop(c, 'replace'),
            child: const Text('전체 교체'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(c, 'merge'),
            child: const Text('합치기'),
          ),
        ],
      ),
    );
    if (how == null || !mounted) return;
    await _run('불러오는 중…', () async {
      if (how == 'replace') {
        await replaceWithUndo(store, nodes!);
        return '메모 $memos개로 바꿨어요';
      }
      final r = await store.merge(nodes!);
      return r.skipped == 0
          ? '메모 ${r.added}개를 추가했어요'
          : '메모 ${r.added}개를 추가하고, 똑같은 ${r.skipped}개는 건너뛰었어요';
    });
  }

  Future<void> _undo() async {
    if (!await confirm(
      context,
      '바꾸기 전으로 되돌릴까요?',
      '마지막으로 복원하거나 전체 교체하기 직전의 내용으로 돌아가요.',
      '되돌리기',
    )) {
      return;
    }
    await _run('되돌리는 중…', () async {
      final nodes = await readBackupFile(store, undoFile(store).path);
      await replaceWithUndo(store, nodes);
      return '되돌렸어요';
    });
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final idle = _busy == null;
    Widget heading(String t) => Padding(
      padding: const EdgeInsets.fromLTRB(16, 24, 16, 4),
      child: Text(t, style: theme.textTheme.titleMedium),
    );
    Widget row(IconData icon, String title, VoidCallback onTap, [String? sub]) =>
        ListTile(
          leading: Icon(icon),
          title: Text(title),
          subtitle: sub == null ? null : Text(sub),
          enabled: idle,
          onTap: onTap,
        );
    return Scaffold(
      appBar: AppBar(
        title: const Text('백업과 휴지통'),
        bottom: idle
            ? null
            : PreferredSize(
                preferredSize: const Size.fromHeight(36),
                child: Column(
                  children: [
                    Text(_busy!),
                    const SizedBox(height: 8),
                    const LinearProgressIndicator(),
                  ],
                ),
              ),
      ),
      body: ListView(
        padding: const EdgeInsets.only(bottom: 24),
        children: [
          heading('내 서버 백업'),
          if (_email == null) ...[
            const Padding(
              padding: EdgeInsets.fromLTRB(16, 4, 16, 8),
              child: Text(
                '앱 주인만 쓸 수 있어요. 연결하면 3일마다 자동으로 백업해요. '
                '연결하지 않아도 메모와 파일 백업은 그대로 쓸 수 있어요.',
              ),
            ),
            row(Icons.login, '로그인', () => _account(register: false)),
            row(
              Icons.key_outlined,
              '처음 등록하기',
              () => _account(register: true),
              '등록 코드가 필요해요. 비밀번호를 잊었을 때도 여기서 다시 정해요.',
            ),
          ] else ...[
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 4, 16, 8),
              child: Text(
                [
                  if (_last == null)
                    '아직 백업하지 않았어요.'
                  else ...[
                    '마지막 백업: ${when(DateTime.fromMillisecondsSinceEpoch(_last!))}',
                    '다음 백업: ${when(DateTime.fromMillisecondsSinceEpoch(_last!).add(backupEvery))} 이후, 인터넷에 연결됐을 때',
                  ],
                  '서버에는 최신 백업 1개만 남아요.',
                  if (_error != null) '\n최근 문제: $_error',
                ].join('\n'),
                style: theme.textTheme.bodyMedium?.copyWith(height: 1.6),
              ),
            ),
            if (_choose) ...[
              const Padding(
                padding: EdgeInsets.symmetric(horizontal: 16, vertical: 8),
                child: Text(
                  '서버에 다른 폰이나 이전 설치의 백업이 있어요. '
                  '고르기 전까지 자동 백업을 멈춰둘게요.',
                  style: TextStyle(fontWeight: FontWeight.w600),
                ),
              ),
              row(Icons.cloud_download_outlined, '서버 백업 복원', _restore),
              row(Icons.cloud_upload_outlined, '이 폰 내용으로 새로 백업', _overwrite),
            ] else ...[
              row(Icons.cloud_upload_outlined, '지금 백업', _backup),
              row(Icons.cloud_download_outlined, '서버 백업 복원', _restore),
            ],
            row(Icons.logout, '로그아웃', () async {
              await server.signOut();
              await _load();
            }, _email),
          ],
          heading('파일'),
          row(
            Icons.ios_share,
            '전체를 파일로 공유',
            () => shareBackup(context, store),
            '사진까지 담겨요. 받은 사람은 누구나 열 수 있으니 보호자 정보가 있는지 확인하세요.',
          ),
          row(Icons.file_open_outlined, '파일 불러오기', _import),
          if (_canUndo) row(Icons.undo, '바꾸기 전으로 되돌리기', _undo),
          heading('휴지통'),
          ListenableBuilder(
            listenable: store,
            builder: (context, _) => row(
              Icons.delete_outline,
              '휴지통 ${store.trash.length}개',
              () => Navigator.push(
                context,
                MaterialPageRoute<void>(builder: (_) => TrashPage(store: store)),
              ),
              '$trashDays일이 지나면 완전히 지워져요.',
            ),
          ),
        ],
      ),
    );
  }
}

class _AccountDialog extends StatefulWidget {
  const _AccountDialog({required this.server, required this.register});
  final Server server;
  final bool register;
  @override
  State<_AccountDialog> createState() => _AccountDialogState();
}

class _AccountDialogState extends State<_AccountDialog> {
  final _code = TextEditingController();
  final _email = TextEditingController();
  final _password = TextEditingController();
  bool _busy = false;
  String? _error;

  @override
  void dispose() {
    _code.dispose();
    _email.dispose();
    _password.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      if (widget.register) {
        await widget.server.register(_code.text, _email.text, _password.text);
      } else {
        await widget.server.signIn(_email.text, _password.text);
      }
      if (mounted) Navigator.pop(context, true);
    } catch (e) {
      if (mounted) {
        setState(() {
          _busy = false;
          _error = friendly(e);
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) => AlertDialog(
    title: Text(widget.register ? '처음 등록하기' : '로그인'),
    scrollable: true,
    content: AutofillGroup(
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          if (widget.register)
            TextField(
              controller: _code,
              autocorrect: false,
              textCapitalization: TextCapitalization.characters,
              decoration: const InputDecoration(labelText: '등록 코드'),
            ),
          TextField(
            controller: _email,
            autocorrect: false,
            keyboardType: TextInputType.emailAddress,
            autofillHints: const [AutofillHints.email],
            decoration: const InputDecoration(labelText: '이메일'),
          ),
          TextField(
            controller: _password,
            obscureText: true,
            autofillHints: [
              widget.register ? AutofillHints.newPassword : AutofillHints.password,
            ],
            decoration: InputDecoration(
              labelText: widget.register ? '새 비밀번호 (8자 이상)' : '비밀번호',
            ),
          ),
          if (_error != null)
            Padding(
              padding: const EdgeInsets.only(top: 12),
              child: Text(
                _error!,
                style: TextStyle(color: Theme.of(context).colorScheme.error),
              ),
            ),
        ],
      ),
    ),
    actions: [
      TextButton(
        onPressed: _busy ? null : () => Navigator.pop(context),
        child: const Text('취소'),
      ),
      FilledButton(
        onPressed: _busy ? null : _submit,
        child: Text(_busy ? '확인하는 중…' : (widget.register ? '등록' : '로그인')),
      ),
    ],
  );
}

class TrashPage extends StatelessWidget {
  const TrashPage({super.key, required this.store});
  final Store store;

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: store,
    builder: (context, _) {
      final items = store.trash;
      return Scaffold(
        appBar: AppBar(
          title: const Text('휴지통'),
          actions: [
            if (items.isNotEmpty)
              TextButton(
                onPressed: () async {
                  if (await confirm(
                    context,
                    '휴지통을 비울까요?',
                    '완전히 지워지고 되돌릴 수 없어요.',
                    '비우기',
                  )) {
                    await store.purge(items);
                  }
                },
                child: const Text('비우기'),
              ),
          ],
        ),
        body: items.isEmpty
            ? const Center(child: Text('휴지통이 비어 있어요'))
            : ListView(
                children: [
                  for (final n in items)
                    ListTile(
                      leading: Icon(n.isFolder ? Icons.folder : Icons.notes),
                      title: Text(n.title),
                      subtitle: Text(
                        '${trashDays - (nowMs() - n.deletedAt!) ~/ Duration.millisecondsPerDay}일 뒤 완전히 지워져요',
                      ),
                      trailing: TextButton(
                        onPressed: () => store.restore(n),
                        child: const Text('되돌리기'),
                      ),
                    ),
                ],
              ),
      );
    },
  );
}
