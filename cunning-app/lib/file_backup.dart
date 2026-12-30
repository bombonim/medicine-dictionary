import 'dart:convert';
import 'dart:io';

import 'package:archive/archive_io.dart';
import 'package:path/path.dart' as p;

import 'store.dart';

/// 카테고리·메모·사진을 zip 파일 하나로 묶는다.
/// [root]가 있으면 그 아래만 담고, 받는 쪽에서 같은 위치에 놓이도록 상위 카테고리도 넣는다.
Future<File> writeBackupFile(
  Store store,
  String path, {
  Node? root,
  bool includeTrash = false,
}) async {
  final nodes = root != null
      ? [...store.pathOf(root), ...store.descendants(root)]
      : (includeTrash ? store.all : store.live).toList();
  final zip = ZipFileEncoder()..create(path);
  final json = utf8.encode(jsonEncode(encodeBackup(nodes)));
  zip.addArchiveFile(ArchiveFile('data.json', json.length, json));
  for (final name in nodes.expand((n) => n.photos).toSet()) {
    final f = store.photoFile(name);
    if (await f.exists()) {
      await zip.addFile(f, 'photos/$name', ZipFileEncoder.store);
    }
  }
  await zip.close();
  return File(path);
}

/// 백업 파일을 읽어 사진을 저장하고 항목 목록을 돌려준다.
/// 메모 목록은 아직 바꾸지 않는다.
Future<List<Node>> readBackupFile(Store store, String path) async {
  final input = InputFileStream(path);
  try {
    final Archive zip;
    try {
      zip = ZipDecoder().decodeStream(input);
    } catch (_) {
      throw const FormatException('컨닝페이퍼 백업 파일이 아니에요');
    }
    final data = zip.findFile('data.json')?.readBytes();
    if (data == null) {
      throw const FormatException('컨닝페이퍼 백업 파일이 아니에요');
    }
    final nodes = parseBackup(jsonDecode(utf8.decode(data)));
    for (final name in nodes.expand((n) => n.photos).toSet()) {
      final bytes = zip.findFile('photos/$name')?.readBytes();
      if (bytes != null) await store.writePhoto(name, bytes);
    }
    return nodes;
  } finally {
    await input.close();
  }
}

/// 전체를 바꾸기 직전의 내용. 실수했을 때 한 번 되돌릴 수 있다.
File undoFile(Store store) =>
    File(p.join(store.photoDir.parent.path, 'before_replace.zip'));

Future<void> replaceWithUndo(Store store, List<Node> nodes) async {
  if (store.all.isNotEmpty) {
    final tmp = '${undoFile(store).path}.tmp';
    await writeBackupFile(store, tmp, includeTrash: true);
    await File(tmp).rename(undoFile(store).path);
  }
  await store.replaceAll(nodes);
}
