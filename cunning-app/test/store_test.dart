import 'dart:convert';
import 'dart:io';

import 'package:cunning_paper/file_backup.dart';
import 'package:cunning_paper/store.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:image/image.dart' as img;

import 'helper.dart';

void main() {
  late Store s;
  late Map<String, Node> n;
  setUp(() async {
    s = await tempStore();
    n = await sample(s);
  });

  List<String> find(String q) =>
      s.search(q).map((h) => s.pathText(h.node)).toList();

  test('pl을 검색하면 경로까지 맨 먼저 나온다', () {
    expect(find('pl').first, '혈액검사 > Catalyst One > PL');
    expect(find('PL'), find('pl'));
    expect(find('pl'), contains('약물 > 항생제 > 주사제 > 세파졸린')); // 내용의 sample
  });

  test('별칭, 띄어쓰기, 여러 단어, 카테고리 이름', () {
    expect(find('췌장염'), ['혈액검사 > Catalyst One > PL']);
    expect(find('catalystone'), ['혈액검사 > Catalyst One']);
    expect(find('혈액 alt'), ['혈액검사 > Catalyst One > ALT']);
    expect(find('항생제'), ['약물 > 항생제']);
    expect(find('  '), isEmpty);
    expect(find('없는말'), isEmpty);
  });

  test('아주 깊은 카테고리', () async {
    String? parent;
    for (var i = 0; i < 60; i++) {
      parent = (await s.add(isFolder: true, title: 'd$i', parentId: parent)).id;
    }
    await s.add(isFolder: false, title: '바닥', parentId: parent);
    expect(find('바닥').single.split(' > ').length, 61);
  });

  test('자기 아래로는 옮길 수 없다', () async {
    expect(s.canMove(n['drug']!, n['inj']!.id), isFalse);
    await s.move(n['drug']!, n['inj']!.id);
    expect(n['drug']!.parentId, isNull);
    await s.move(n['inj']!, n['blood']!.id);
    expect(s.pathText(n['cef']!), '혈액검사 > 주사제 > 세파졸린');
  });

  test('순서를 바꾸면 다시 열어도 유지된다', () async {
    await s.reorder(n['cat']!.id, [n['alt']!.id, n['pl']!.id]);
    await s.reload();
    expect(s.children(n['cat']!.id).map((e) => e.title), ['ALT', 'PL']);
  });

  test('카테고리를 지우면 함께 휴지통으로 가고 되돌릴 수 있다', () async {
    await s.trashNode(n['alt']!);
    await s.trashNode(n['blood']!);
    expect(find('pl'), isNot(contains('혈액검사 > Catalyst One > PL')));
    expect(s.trash.length, 2);
    await s.restore(n['blood']!);
    expect(find('pl').first, '혈액검사 > Catalyst One > PL');
    expect(s.children(n['cat']!.id).map((e) => e.title), ['PL']);
  });

  test('상위가 휴지통에 있으면 되돌린 메모는 처음으로 간다', () async {
    await s.trashNode(n['alt']!);
    await s.trashNode(n['blood']!);
    await s.restore(n['alt']!);
    expect(s.pathText(n['alt']!), 'ALT');
  });

  test('30일 지난 것과 안 쓰는 사진만 정리한다', () async {
    final keep = await s.addPhoto(picture());
    final orphan = await s.addPhoto(picture(100, 100, 10));
    n['pl']!.photos = [keep];
    await s.save(n['pl']!);
    await s.trashNode(n['alt']!);
    await s.trashNode(n['drug']!);
    for (final x in s.all.where((x) => x.deletedRoot == n['drug']!.id)) {
      x.deletedAt = nowMs() - const Duration(days: 31).inMilliseconds;
    }
    await s.cleanUp();
    await s.reload();
    expect(s.node(n['cef']!.id), isNull);
    expect(s.node(n['alt']!.id), isNotNull);
    expect(s.photoFile(keep).existsSync(), isTrue);
    expect(s.photoFile(orphan).existsSync(), isFalse);
  });

  test('사진은 1600px로 줄어든다', () async {
    final name = await s.addPhoto(picture());
    final im = img.decodeJpg(await s.photoFile(name).readAsBytes())!;
    expect([im.width, im.height], [1600, 800]);
  });

  group('파일 백업', () {
    test('전체 교체: 사진까지 그대로 옮겨지고 되돌릴 수 있다', () async {
      final photo = await s.addPhoto(picture());
      n['pl']!.photos = [photo];
      await s.save(n['pl']!);
      final f = await writeBackupFile(s, '${s.photoDir.path}/../a.zip');
      final other = await tempStore();
      await other.add(isFolder: false, title: '원래 메모');
      await replaceWithUndo(other, await readBackupFile(other, f.path));
      expect(other.pathText(other.search('pl').first.node), '혈액검사 > Catalyst One > PL');
      expect(await other.photoFile(photo).readAsBytes(), await s.photoFile(photo).readAsBytes());
      await replaceWithUndo(other, await readBackupFile(other, undoFile(other).path));
      expect(other.live.single.title, '원래 메모');
    });

    test('일부 공유는 고른 카테고리만 담고, 합치면 같은 위치에 놓인다', () async {
      final f = await writeBackupFile(s, '${s.photoDir.path}/../b.zip', root: n['cat']);
      final other = await tempStore();
      final blood = await other.add(isFolder: true, title: '혈액검사');
      final cat = await other.add(isFolder: true, title: 'catalyst one', parentId: blood.id);
      await other.add(isFolder: false, title: 'PL', parentId: cat.id, body: '내 메모');
      final nodes = await readBackupFile(other, f.path);
      expect(nodes.any((x) => x.title == '약물'), isFalse);
      final r = await other.merge(nodes);
      expect([r.added, r.skipped], [2, 0]);
      expect(other.children(null).length, 1);
      expect(other.children(cat.id).where((x) => x.title == 'PL').length, 2);
      final again = await other.merge(await readBackupFile(other, f.path));
      expect([again.added, again.skipped], [0, 2]);
    });

    test('휴지통에 있는 메모는 공유되지 않는다', () async {
      await s.trashNode(n['alt']!);
      final f = await writeBackupFile(s, '${s.photoDir.path}/../c.zip');
      final nodes = await readBackupFile(await tempStore(), f.path);
      expect(nodes.any((x) => x.title == 'ALT'), isFalse);
    });

    test('엉뚱한 파일은 거절하고 메모는 그대로다', () async {
      final f = File('${s.photoDir.path}/../bad.zip')..writeAsStringSync('hello');
      await expectLater(readBackupFile(s, f.path), throwsFormatException);
      expect(() => parseBackup({'x': 1}), throwsFormatException);
      expect(s.live.length, 8);
    });

    test('손상된 연결(순환, 없는 상위)과 위험한 사진 이름', () {
      final data = encodeBackup([
        Node(id: 'a', isFolder: true, title: 'a', parentId: 'b'),
        Node(id: 'b', isFolder: true, title: 'b', parentId: 'a'),
        Node(id: 'c', isFolder: false, title: 'c', parentId: '없음',
            photos: ['../../evil.jpg']),
      ]);
      final nodes = parseBackup(jsonDecode(jsonEncode(data)));
      expect(nodes.where((x) => x.parentId == null).length, 2);
      expect(nodes.last.photos, isEmpty);
    });
  });
}
