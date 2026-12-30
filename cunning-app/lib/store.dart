import 'dart:convert';
import 'dart:io';

import 'package:crypto/crypto.dart';
import 'package:flutter/foundation.dart';
import 'package:image/image.dart' as img;
import 'package:path/path.dart' as p;
import 'package:sqflite/sqflite.dart';
import 'package:uuid/uuid.dart';

const trashDays = 30;
final photoNamePattern = RegExp(r'^[0-9a-f]{64}\.jpg$');

int nowMs() => DateTime.now().millisecondsSinceEpoch;

/// 카테고리 또는 메모 하나.
class Node {
  Node({
    required this.id,
    required this.isFolder,
    required this.title,
    this.parentId,
    this.body = '',
    this.alias = '',
    this.photos = const [],
    this.sort = 0,
    int? createdAt,
    int? updatedAt,
    this.deletedAt,
    this.deletedRoot,
  }) : createdAt = createdAt ?? nowMs(),
       updatedAt = updatedAt ?? nowMs();

  final String id;
  final bool isFolder;
  String? parentId;
  String title;
  String body;
  String alias;
  List<String> photos;
  int sort;
  int createdAt;
  int updatedAt;

  /// 휴지통에 들어간 시각과, 함께 지워진 묶음의 맨 위 항목.
  int? deletedAt;
  String? deletedRoot;

  bool get inTrash => deletedAt != null;

  Map<String, Object?> toMap() => {
    'id': id,
    'parent_id': parentId,
    'kind': isFolder ? 'folder' : 'memo',
    'title': title,
    'body': body,
    'alias': alias,
    'photos': jsonEncode(photos),
    'sort': sort,
    'created_at': createdAt,
    'updated_at': updatedAt,
    'deleted_at': deletedAt,
    'deleted_root': deletedRoot,
  };

  static Node fromMap(Map<String, Object?> m) {
    final raw = jsonDecode(m['photos'] as String? ?? '[]') as List;
    return Node(
      id: m['id'] as String,
      parentId: m['parent_id'] as String?,
      isFolder: m['kind'] == 'folder',
      title: m['title'] as String,
      body: m['body'] as String? ?? '',
      alias: m['alias'] as String? ?? '',
      photos: [
        for (final x in raw)
          if (x is String && photoNamePattern.hasMatch(x)) x,
      ],
      sort: (m['sort'] as num?)?.toInt() ?? 0,
      createdAt: (m['created_at'] as num?)?.toInt(),
      updatedAt: (m['updated_at'] as num?)?.toInt(),
      deletedAt: (m['deleted_at'] as num?)?.toInt(),
      deletedRoot: m['deleted_root'] as String?,
    );
  }
}

/// 백업 데이터를 읽는다. 형식이 틀리면 [FormatException].
/// 끊어진 상위 연결과 순환은 최상위로 돌려서 항목이 사라지지 않게 한다.
List<Node> parseBackup(Object? data) {
  if (data is! Map || data['app'] != 'cunning-paper' || data['nodes'] is! List) {
    throw const FormatException('컨닝페이퍼 백업 파일이 아니에요');
  }
  if ((data['version'] as num? ?? 0) > 1) {
    throw const FormatException('더 새로운 앱에서 만든 백업이에요. 앱을 먼저 업데이트해 주세요');
  }
  final byId = <String, Node>{};
  try {
    for (final m in data['nodes'] as List) {
      final n = Node.fromMap((m as Map).cast<String, Object?>());
      byId[n.id] = n;
    }
  } on FormatException {
    throw const FormatException('백업 파일이 손상됐어요');
  } on TypeError {
    throw const FormatException('백업 파일이 손상됐어요');
  }
  for (final n in byId.values) {
    final parent = byId[n.parentId];
    if (parent == null || !parent.isFolder) n.parentId = null;
  }
  for (final n in byId.values) {
    final seen = {n.id};
    for (var q = n; q.parentId != null; q = byId[q.parentId]!) {
      if (!seen.add(q.parentId!)) {
        q.parentId = null;
        break;
      }
    }
  }
  return byId.values.toList();
}

Map<String, Object?> encodeBackup(Iterable<Node> nodes) => {
  'app': 'cunning-paper',
  'version': 1,
  'nodes': [for (final n in nodes) n.toMap()],
};

class SearchHit {
  SearchHit(this.node, this.rank, this.snippet);
  final Node node;
  final int rank;
  final String snippet;
}

class MergeResult {
  int added = 0;
  int skipped = 0;
}

class Store extends ChangeNotifier {
  Store._(this.db, this.photoDir);

  final Database db;
  final Directory photoDir;
  final Map<String, Node> _nodes = {};

  static Future<Store> open(
    String dir, {
    DatabaseFactory? factory,
  }) async {
    final options = OpenDatabaseOptions(
      version: 1,
      onCreate: (db, _) async {
        await db.execute('''
          create table node(
            id text primary key, parent_id text, kind text not null,
            title text not null, body text not null, alias text not null,
            photos text not null, sort integer not null,
            created_at integer not null, updated_at integer not null,
            deleted_at integer, deleted_root text)''');
        await db.execute(
          'create table meta(key text primary key, value text not null)',
        );
      },
    );
    final db = await (factory ?? databaseFactory).openDatabase(
      p.join(dir, 'cunning.db'),
      options: options,
    );
    final photos = Directory(p.join(dir, 'photos'));
    await photos.create(recursive: true);
    final store = Store._(db, photos);
    await store.reload();
    return store;
  }

  Future<void> reload() async {
    final rows = await db.query('node');
    _nodes
      ..clear()
      ..addEntries(
        rows.map(Node.fromMap).map((n) => MapEntry(n.id, n)),
      );
    notifyListeners();
  }

  // ── 설정값 ────────────────────────────────────────────────

  Future<String?> meta(String key) async {
    final r = await db.query('meta', where: 'key = ?', whereArgs: [key]);
    return r.isEmpty ? null : r.first['value'] as String;
  }

  Future<void> setMeta(String key, String? value) async {
    if (value == null) {
      await db.delete('meta', where: 'key = ?', whereArgs: [key]);
    } else {
      await db.insert('meta', {
        'key': key,
        'value': value,
      }, conflictAlgorithm: ConflictAlgorithm.replace);
    }
  }

  // ── 조회 ──────────────────────────────────────────────────

  Iterable<Node> get all => _nodes.values;
  Iterable<Node> get live => _nodes.values.where((n) => !n.inTrash);
  Node? node(String? id) => id == null ? null : _nodes[id];

  List<Node> children(String? parentId) =>
      live.where((n) => n.parentId == parentId).toList()
        ..sort((a, b) {
          final c = a.sort.compareTo(b.sort);
          return c != 0 ? c : a.createdAt.compareTo(b.createdAt);
        });

  /// 최상위부터 자기 자신까지.
  List<Node> pathOf(Node n) {
    final out = <Node>[];
    for (Node? q = n; q != null; q = node(q.parentId)) {
      out.insert(0, q);
    }
    return out;
  }

  String pathText(Node n) => pathOf(n).map((e) => e.title).join(' > ');

  List<Node> descendants(Node root, {bool includeTrash = false}) {
    final byParent = <String?, List<Node>>{};
    for (final n in includeTrash ? all : live) {
      byParent.putIfAbsent(n.parentId, () => []).add(n);
    }
    final out = <Node>[];
    final queue = [root];
    while (queue.isNotEmpty) {
      final kids = byParent[queue.removeLast().id] ?? const [];
      out.addAll(kids);
      queue.addAll(kids);
    }
    return out;
  }

  // ── 검색 ──────────────────────────────────────────────────

  static String _norm(String s) => s.toLowerCase();
  static String _tight(String s) => s.toLowerCase().replaceAll(RegExp(r'\s+'), '');

  /// 대소문자와 띄어쓰기를 가리지 않는다. 여러 단어는 모두 들어 있어야 하고,
  /// 경로에 있는 단어도 쳐준다. (예: "혈액 pl")
  List<SearchHit> search(String query) {
    final q = _tight(query);
    if (q.isEmpty) return [];
    final words = _norm(query).trim().split(RegExp(r'\s+'));
    final hits = <SearchHit>[];
    for (final n in live) {
      final title = _tight(n.title);
      final alias = _tight(n.alias);
      final body = _tight(n.body);
      int? rank;
      if (title == q) {
        rank = 0;
      } else if (n.alias.split(',').any((a) => _tight(a) == q)) {
        rank = 1;
      } else if (title.startsWith(q)) {
        rank = 2;
      } else if (title.contains(q)) {
        rank = 3;
      } else if (alias.contains(q)) {
        rank = 4;
      } else if (body.contains(q)) {
        rank = 6;
      } else if (words.length > 1) {
        final own = '$title\n$alias\n$body';
        final path = _tight(pathText(n));
        if (words.any(own.contains) &&
            words.every((w) => own.contains(w) || path.contains(w))) {
          rank = words.any(title.contains) ? 5 : 7;
        }
      }
      if (rank != null) hits.add(SearchHit(n, rank, _snippet(n, words)));
    }
    hits.sort((a, b) {
      var c = a.rank.compareTo(b.rank);
      if (c == 0) c = a.node.title.length.compareTo(b.node.title.length);
      return c != 0 ? c : a.node.title.compareTo(b.node.title);
    });
    return hits;
  }

  static String _snippet(Node n, List<String> words) {
    final lines = n.body.split('\n').where((l) => l.trim().isNotEmpty);
    if (lines.isEmpty) return '';
    final line = lines.firstWhere(
      (l) => words.any(_norm(l).contains),
      orElse: () => lines.first,
    ).trim();
    final at = words
        .map(_norm(line).indexOf)
        .where((i) => i >= 0)
        .fold<int>(-1, (a, b) => a < 0 || b < a ? b : a);
    return at > 30 ? '…${line.substring(at - 20)}' : line;
  }

  // ── 쓰기 ──────────────────────────────────────────────────

  Future<void> _put(Iterable<Node> nodes) async {
    final batch = db.batch();
    for (final n in nodes) {
      batch.insert(
        'node',
        n.toMap(),
        conflictAlgorithm: ConflictAlgorithm.replace,
      );
    }
    await batch.commit(noResult: true);
    notifyListeners();
  }

  int _nextSort(String? parentId) =>
      children(parentId).fold(-1, (m, n) => n.sort > m ? n.sort : m) + 1;

  Future<Node> add({
    required bool isFolder,
    required String title,
    String? parentId,
    String body = '',
    String alias = '',
    List<String> photos = const [],
  }) async {
    final n = Node(
      id: const Uuid().v4(),
      isFolder: isFolder,
      title: title,
      parentId: parentId,
      body: body,
      alias: alias,
      photos: photos,
      sort: _nextSort(parentId),
    );
    _nodes[n.id] = n;
    await _put([n]);
    return n;
  }

  Future<void> save(Node n) async {
    if (!_nodes.containsKey(n.id)) return;
    n.updatedAt = nowMs();
    await _put([n]);
  }

  bool canMove(Node n, String? parentId) {
    if (n.id == parentId) return false;
    final target = node(parentId);
    return target == null || !pathOf(target).contains(n);
  }

  Future<void> move(Node n, String? parentId) async {
    if (!canMove(n, parentId) || n.parentId == parentId) return;
    n.sort = _nextSort(parentId);
    n.parentId = parentId;
    await save(n);
  }

  Future<void> reorder(String? parentId, List<String> ids) async {
    final changed = <Node>[];
    for (var i = 0; i < ids.length; i++) {
      final n = _nodes[ids[i]]!;
      if (n.sort != i) {
        n.sort = i;
        changed.add(n);
      }
    }
    await _put(changed);
  }

  // ── 휴지통 ────────────────────────────────────────────────

  List<Node> get trash =>
      all.where((n) => n.inTrash && n.deletedRoot == n.id).toList()
        ..sort((a, b) => b.deletedAt!.compareTo(a.deletedAt!));

  Future<void> trashNode(Node n) async {
    final at = nowMs();
    final batch = [n, ...descendants(n)];
    for (final x in batch) {
      x
        ..deletedAt = at
        ..deletedRoot = n.id;
    }
    await _put(batch);
  }

  Future<void> restore(Node root) async {
    final batch = all.where((n) => n.deletedRoot == root.id).toList();
    final parent = node(root.parentId);
    if (parent == null || parent.inTrash) root.parentId = null;
    root.sort = _nextSort(root.parentId);
    for (final n in batch) {
      n
        ..deletedAt = null
        ..deletedRoot = null;
    }
    await _put(batch);
  }

  Future<void> purge(Iterable<Node> roots) async {
    final ids = roots.map((r) => r.id).toSet();
    final gone = all.where((n) => ids.contains(n.deletedRoot)).toList();
    final batch = db.batch();
    for (final n in gone) {
      _nodes.remove(n.id);
      batch.delete('node', where: 'id = ?', whereArgs: [n.id]);
    }
    await batch.commit(noResult: true);
    notifyListeners();
  }

  /// 앱을 켤 때: 30일 지난 휴지통과 아무 메모도 쓰지 않는 사진을 정리한다.
  Future<void> cleanUp() async {
    final limit = nowMs() - const Duration(days: trashDays).inMilliseconds;
    await purge(trash.where((n) => n.deletedAt! < limit).toList());
    final used = all.expand((n) => n.photos).toSet();
    await for (final f in photoDir.list()) {
      if (f is File && !used.contains(p.basename(f.path))) await f.delete();
    }
  }

  // ── 사진 ──────────────────────────────────────────────────

  File photoFile(String name) => File(p.join(photoDir.path, name));

  Future<String> addPhoto(Uint8List bytes) async {
    final jpg = await compute(shrinkPhoto, bytes);
    final name = '${sha256.convert(jpg)}.jpg';
    await writePhoto(name, jpg);
    return name;
  }

  Future<void> writePhoto(String name, List<int> bytes) async {
    final f = photoFile(name);
    if (await f.exists()) return;
    final tmp = File('${f.path}.tmp');
    await tmp.writeAsBytes(bytes, flush: true);
    await tmp.rename(f.path);
  }

  // ── 가져오기 ──────────────────────────────────────────────

  Future<void> replaceAll(List<Node> nodes) async {
    await db.transaction((t) async {
      await t.delete('node');
      final b = t.batch();
      for (final n in nodes) {
        b.insert('node', n.toMap());
      }
      await b.commit(noResult: true);
    });
    await reload();
  }

  /// 같은 위치의 같은 이름 카테고리는 하나로 합치고, 메모는 덮어쓰지 않는다.
  /// 내용까지 똑같은 메모만 건너뛴다.
  Future<MergeResult> merge(List<Node> incoming) async {
    final result = MergeResult();
    final byParent = <String?, List<Node>>{};
    for (final n in incoming.where((n) => !n.inTrash)) {
      byParent.putIfAbsent(n.parentId, () => []).add(n);
    }
    final fresh = <Node>[];

    void walk(String? from, String? to) {
      final kids = (byParent[from] ?? [])
        ..sort((a, b) => a.sort.compareTo(b.sort));
      for (final n in kids) {
        final here = children(to);
        final same = here.where(
          (h) =>
              h.isFolder == n.isFolder &&
              h.title.trim().toLowerCase() == n.title.trim().toLowerCase(),
        );
        if (n.isFolder && same.isNotEmpty) {
          walk(n.id, same.first.id);
          continue;
        }
        if (!n.isFolder &&
            same.any(
              (h) =>
                  h.body == n.body &&
                  h.alias == n.alias &&
                  listEquals(h.photos, n.photos),
            )) {
          result.skipped++;
          continue;
        }
        final copy = Node(
          id: const Uuid().v4(),
          isFolder: n.isFolder,
          title: n.title,
          parentId: to,
          body: n.body,
          alias: n.alias,
          photos: n.photos,
          sort: _nextSort(to),
          createdAt: n.createdAt,
          updatedAt: n.updatedAt,
        );
        _nodes[copy.id] = copy;
        fresh.add(copy);
        if (n.isFolder) {
          walk(n.id, copy.id);
        } else {
          result.added++;
        }
      }
    }

    walk(null, null);
    await _put(fresh);
    return result;
  }
}

/// 긴 변 1600px JPEG로 줄인다. 다시 만들기 때문에 촬영 위치 정보도 빠진다.
Uint8List shrinkPhoto(Uint8List bytes) {
  final decoded = img.decodeImage(bytes);
  if (decoded == null) throw const FormatException('읽을 수 없는 사진이에요');
  var im = img.bakeOrientation(decoded);
  if (im.width > 1600 || im.height > 1600) {
    im = im.width >= im.height
        ? img.copyResize(im, width: 1600, interpolation: img.Interpolation.average)
        : img.copyResize(im, height: 1600, interpolation: img.Interpolation.average);
  }
  final flat = img.Image(width: im.width, height: im.height);
  img.fill(flat, color: img.ColorRgb8(255, 255, 255));
  img.compositeImage(flat, im);
  return img.encodeJpg(flat, quality: 75);
}
