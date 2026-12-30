import 'dart:convert';
import 'dart:io';

import 'package:cunning_paper/server.dart';
import 'package:cunning_paper/store.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

import 'helper.dart';

class FakeCloud {
  bool online = true;
  bool failPhotos = false;
  bool rejectRefresh = false;
  Map<String, dynamic>? row;
  final photos = <String, List<int>>{};

  http.Client get client => MockClient((r) async {
    if (!online) throw const SocketException('offline');
    final path = r.url.path;
    http.Response ok(Object? o) => http.Response.bytes(
      utf8.encode(jsonEncode(o)), 200,
    );
    if (path.endsWith('/health') || path.endsWith('204')) return http.Response('', 200);
    if (path.endsWith('/token')) {
      if (rejectRefresh) return http.Response('', 400);
      return ok({
        'access_token': 'a', 'expires_in': 3600, 'refresh_token': 'r',
        'user': {'id': 'u1', 'email': 'me@x.kr'},
      });
    }
    if (path.contains('/rest/v1/backups')) {
      if (r.method == 'GET') return ok(row == null ? [] : [row]);
      row = {
        ...jsonDecode(utf8.decode(r.bodyBytes)) as Map<String, dynamic>,
        'created_at': DateTime.now().toUtc().toIso8601String(),
      };
      return http.Response('', 201);
    }
    if (path.contains('/object/list/')) {
      return ok([for (final k in photos.keys) {'name': k.split('/').last}]);
    }
    final key = path.split('/photos/').last;
    if (r.method == 'POST') {
      if (failPhotos) return http.Response('', 500);
      photos[key] = r.bodyBytes;
      return ok({});
    }
    if (r.method == 'DELETE') {
      for (final x in jsonDecode(r.body)['prefixes'] as List) {
        photos.remove(x);
      }
      return ok([]);
    }
    return http.Response.bytes(photos[key]!, 200);
  });
}

void main() {
  late FakeCloud cloud;
  late Store s;
  late Server server;
  late Map<String, Node> n;

  Future<void> ago(String key, Duration d) =>
      s.setMeta(key, '${nowMs() - d.inMilliseconds}');

  setUp(() async {
    cloud = FakeCloud();
    s = await tempStore();
    n = await sample(s);
    server = Server(s, client: cloud.client);
    await server.signIn('me@x.kr', 'password');
  });

  test('3일이 지나야 자동 백업하고, 최신 1개만 남는다', () async {
    expect(await server.tick(), Notice.clear);
    n['pl']!.body = '고침';
    await s.save(n['pl']!);
    await ago('last_backup', const Duration(days: 2, hours: 23));
    expect(await server.tick(), isNull);
    expect(jsonEncode(cloud.row!['data']), isNot(contains('고침')));
    await ago('last_backup', const Duration(days: 3, minutes: 1));
    expect(await server.tick(), Notice.clear);
    expect(jsonEncode(cloud.row!['data']), contains('고침'));
  });

  test('인터넷이 3일 넘게 끊기면 하루 한 번 알리고, 연결되면 백업한다', () async {
    cloud.online = false;
    await ago('last_online', const Duration(days: 2));
    expect(await server.tick(), isNull);
    await ago('last_online', const Duration(days: 3, minutes: 1));
    expect(await server.tick(), Notice.offline);
    expect(await server.tick(), isNull);
    await ago('notice_offline', const Duration(hours: 25));
    expect(await server.tick(), Notice.offline);
    cloud.online = true;
    expect(await server.tick(), Notice.clear);
  });

  test('로그인하지 않은 사람에게는 알림도 백업도 없다', () async {
    await server.signOut();
    cloud.online = false;
    expect(await server.tick(), isNull);
  });

  test('도중에 실패하면 이전 백업이 그대로 남는다', () async {
    await server.backup();
    final before = jsonEncode(cloud.row);
    n['pl']!.photos = [await s.addPhoto(picture())];
    await s.save(n['pl']!);
    cloud.failPhotos = true;
    await expectLater(server.backup(), throwsA(isA<ServerError>()));
    expect(jsonEncode(cloud.row), before);
    cloud.failPhotos = false;
    await server.backup();
    expect(cloud.photos.length, 1);
    n['pl']!.photos = [];
    await s.save(n['pl']!);
    await server.backup();
    expect(cloud.photos, isEmpty);
  });

  test('새 폰은 기존 백업을 덮어쓰지 않고, 복원하면 이어서 백업한다', () async {
    final photo = await s.addPhoto(picture());
    n['pl']!.photos = [photo];
    await s.save(n['pl']!);
    await s.trashNode(n['alt']!);
    await server.backup();

    final phone2 = await tempStore();
    final server2 = Server(phone2, client: cloud.client);
    await server2.signIn('me@x.kr', 'password');
    expect(await server2.tick(), Notice.choose);
    expect(cloud.row!['item_count'], 8);
    expect(await server2.restore(), 2);
    expect(phone2.photoFile(photo).existsSync(), isTrue);
    expect(phone2.trash.single.title, 'ALT');
    await server2.backup();
    // 이제 예전 폰이 새 폰의 백업을 덮어쓰지 못한다.
    await expectLater(server.backup(), throwsA(isA<OtherBackupExists>()));
    await server.backup(overwriteOther: true);
  });

  test('로그인이 풀리면 알려준다', () async {
    await s.setMeta('access_exp', '0');
    cloud.rejectRefresh = true;
    expect(await server.tick(), Notice.signedOut);
  });

  test('동시에 두 번 백업하지 않는다', () async {
    final a = server.backup();
    await expectLater(server.backup(), throwsA(isA<ServerError>()));
    await a;
  });
}
