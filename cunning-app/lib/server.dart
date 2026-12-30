import 'dart:convert';
import 'dart:io';

import 'package:http/http.dart' as http;
import 'package:uuid/uuid.dart';

import 'file_backup.dart';
import 'store.dart';

const _url = 'https://svqswkjcbfqqqkwjwxyt.supabase.co';
// 공개용 키. 실제 접근은 서버의 권한 규칙이 주인 계정으로만 막는다.
const _key = 'sb_publishable_OpBa-ei2vzOiD3kJGCZk0w_agn3ArCW';
const backupEvery = Duration(days: 3);

class ServerError implements Exception {
  ServerError(this.message, {this.signedOut = false});
  final String message;
  final bool signedOut;
  @override
  String toString() => message;
}

/// 다른 폰(또는 앱을 지우기 전)의 백업이 있어서 덮어쓰기 전에 물어봐야 한다.
class OtherBackupExists implements Exception {}

class ServerInfo {
  ServerInfo(this.deviceId, this.createdAt, this.count);
  final String deviceId;
  final DateTime createdAt;
  final int count;
}

class Server {
  Server(this.store, {http.Client? client}) : _http = client ?? http.Client();

  final Store store;
  final http.Client _http;

  static const _timeout = Duration(seconds: 30);

  Future<bool> get signedIn async => await store.meta('refresh') != null;

  // ── 계정 ──────────────────────────────────────────────────

  Future<void> register(String code, String email, String password) async {
    final r = await _http
        .post(
          Uri.parse('$_url/functions/v1/owner-setup'),
          headers: {'apikey': _key, 'Content-Type': 'application/json'},
          body: jsonEncode({'code': code, 'email': email, 'password': password}),
        )
        .timeout(_timeout);
    if (r.statusCode == 403) throw ServerError('등록 코드가 맞지 않아요');
    if (r.statusCode == 400) {
      throw ServerError('이메일과 비밀번호(8자 이상)를 확인해 주세요');
    }
    if (r.statusCode != 200) throw ServerError('등록하지 못했어요 (${r.statusCode})');
    await signIn(email, password);
  }

  Future<void> signIn(String email, String password) async {
    final r = await _token('password', {
      'email': email.trim().toLowerCase(),
      'password': password,
    });
    if (r.statusCode == 400) throw ServerError('이메일이나 비밀번호가 맞지 않아요');
    if (r.statusCode != 200) throw ServerError('로그인하지 못했어요 (${r.statusCode})');
    await _keep(r);
    await store.setMeta('last_online', '${nowMs()}');
    await store.setMeta('last_error', null);
  }

  Future<void> signOut() async {
    for (final k in ['access', 'access_exp', 'refresh', 'uid', 'email',
        'known_device', 'last_backup', 'last_error', 'needs_choice']) {
      await store.setMeta(k, null);
    }
  }

  Future<http.Response> _token(String grant, Map<String, String> body) => _http
      .post(
        Uri.parse('$_url/auth/v1/token?grant_type=$grant'),
        headers: {'apikey': _key, 'Content-Type': 'application/json'},
        body: jsonEncode(body),
      )
      .timeout(_timeout);

  Future<void> _keep(http.Response r) async {
    final j = jsonDecode(r.body) as Map<String, dynamic>;
    final expires = nowMs() + ((j['expires_in'] as num).toInt() - 120) * 1000;
    await store.setMeta('access', j['access_token'] as String);
    await store.setMeta('access_exp', '$expires');
    await store.setMeta('refresh', j['refresh_token'] as String);
    await store.setMeta('uid', j['user']['id'] as String);
    await store.setMeta('email', j['user']['email'] as String);
  }

  Future<String> _access() async {
    for (var attempt = 0; ; attempt++) {
      final refresh = await store.meta('refresh');
      if (refresh == null) throw ServerError('로그인이 필요해요', signedOut: true);
      final exp = int.tryParse(await store.meta('access_exp') ?? '') ?? 0;
      if (exp > nowMs()) return (await store.meta('access'))!;
      final r = await _token('refresh_token', {'refresh_token': refresh});
      if (r.statusCode == 200) {
        await _keep(r);
        continue;
      }
      // 뒤에서 도는 백업이 먼저 갱신했을 수 있으니 한 번 더 읽어본다.
      if (r.statusCode == 400 || r.statusCode == 401 || r.statusCode == 403) {
        if (attempt == 0) {
          await Future<void>.delayed(const Duration(seconds: 1));
          if (await store.meta('refresh') != refresh) continue;
        }
        throw ServerError('로그인이 풀렸어요. 다시 로그인해 주세요', signedOut: true);
      }
      throw ServerError('서버가 응답하지 않아요 (${r.statusCode})');
    }
  }

  Future<http.Response> _send(
    String method,
    String path, {
    Object? json,
    List<int>? bytes,
    Map<String, String> headers = const {},
  }) async {
    final req = http.Request(method, Uri.parse('$_url$path'))
      ..headers.addAll({
        'apikey': _key,
        'Authorization': 'Bearer ${await _access()}',
        ...headers,
      });
    if (json != null) {
      req.headers['Content-Type'] = 'application/json';
      req.bodyBytes = utf8.encode(jsonEncode(json));
    } else if (bytes != null) {
      req.headers['Content-Type'] = 'image/jpeg';
      req.bodyBytes = bytes;
    }
    const limit = Duration(minutes: 2);
    final r = await http.Response.fromStream(
      await _http.send(req).timeout(limit),
    ).timeout(limit);
    if (r.statusCode == 413) throw ServerError('서버 저장 공간이나 크기 제한을 넘었어요');
    if (r.statusCode >= 300) throw ServerError('서버 오류 (${r.statusCode})');
    return r;
  }

  // ── 백업 ──────────────────────────────────────────────────

  Future<String> _deviceId() async {
    var id = await store.meta('device_id');
    if (id == null) {
      id = const Uuid().v4();
      await store.setMeta('device_id', id);
    }
    return id;
  }

  Future<ServerInfo?> info() async {
    final r = await _send(
      'GET',
      '/rest/v1/backups?select=device_id,created_at,item_count',
    );
    final rows = jsonDecode(utf8.decode(r.bodyBytes)) as List;
    if (rows.isEmpty) return null;
    return ServerInfo(
      rows[0]['device_id'] as String,
      DateTime.parse(rows[0]['created_at'] as String).toLocal(),
      rows[0]['item_count'] as int,
    );
  }

  /// 서버의 백업이 이 폰 것이 아니거나, 이 폰이 텅 비었는데 서버에는 내용이 있으면 참.
  Future<bool> mustAsk(ServerInfo? s) async {
    if (s == null || s.count == 0) return false;
    final mine =
        s.deviceId == await _deviceId() ||
        s.deviceId == await store.meta('known_device');
    return !mine || store.all.isEmpty;
  }

  Future<Set<String>> _serverPhotos(String uid) async {
    final names = <String>{};
    for (var offset = 0; ; offset += 1000) {
      final r = await _send('POST', '/storage/v1/object/list/photos', json: {
        'prefix': uid,
        'limit': 1000,
        'offset': offset,
        'sortBy': {'column': 'name', 'order': 'asc'},
      });
      final page = jsonDecode(r.body) as List;
      names.addAll(page.map((e) => e['name'] as String));
      if (page.length < 1000) return names;
    }
  }

  /// 사진을 먼저 올리고, 메모 백업 한 줄을 통째로 바꾼 뒤, 안 쓰는 사진을 지운다.
  /// 중간에 끊겨도 이전 백업은 그대로 남는다.
  Future<void> backup({bool overwriteOther = false}) async {
    if (!await _lock()) throw ServerError('이미 백업하는 중이에요');
    try {
      if (!overwriteOther && await mustAsk(await info())) {
        await store.setMeta('needs_choice', '1');
        throw OtherBackupExists();
      }
      final uid = (await store.meta('uid'))!;
      final nodes = store.all.toList();
      final data = encodeBackup(nodes);
      final wanted = nodes.expand((n) => n.photos).toSet();
      final there = await _serverPhotos(uid);
      for (final name in wanted.difference(there)) {
        final f = store.photoFile(name);
        if (!await f.exists()) continue;
        await _send(
          'POST',
          '/storage/v1/object/photos/$uid/$name',
          bytes: await f.readAsBytes(),
          headers: {'x-upsert': 'true'},
        );
      }
      final device = await _deviceId();
      await _send(
        'POST',
        '/rest/v1/backups?on_conflict=user_id',
        json: {
          'user_id': uid,
          'device_id': device,
          'item_count': nodes.length,
          'data': data,
        },
        headers: {'Prefer': 'resolution=merge-duplicates,return=minimal'},
      );
      await store.setMeta('last_backup', '${nowMs()}');
      await store.setMeta('last_error', null);
      await store.setMeta('needs_choice', null);
      final unused = there.difference(wanted).toList();
      try {
        for (var i = 0; i < unused.length; i += 500) {
          await _send('DELETE', '/storage/v1/object/photos', json: {
            'prefixes': [for (final n in unused.skip(i).take(500)) '$uid/$n'],
          });
        }
      } catch (_) {
        // 백업은 이미 끝났다. 남은 사진은 다음 백업 때 지운다.
      }
    } finally {
      await store.setMeta('backup_lock', null);
    }
  }

  Future<bool> _lock() => store.db.transaction((t) async {
    final r = await t.query('meta', where: "key = 'backup_lock'");
    final at = r.isEmpty ? 0 : int.parse(r.first['value'] as String);
    if (nowMs() - at < const Duration(minutes: 15).inMilliseconds) return false;
    await t.rawInsert(
      "insert or replace into meta(key, value) values('backup_lock', ?)",
      ['${nowMs()}'],
    );
    return true;
  });

  Future<int> restore() async {
    final r = await _send('GET', '/rest/v1/backups?select=device_id,data,created_at');
    final rows = jsonDecode(utf8.decode(r.bodyBytes)) as List;
    if (rows.isEmpty) throw ServerError('서버에 저장된 백업이 없어요');
    final nodes = parseBackup(rows[0]['data']);
    final uid = (await store.meta('uid'))!;
    // 사진을 모두 받은 다음에만 메모를 바꾼다.
    final there = await _serverPhotos(uid);
    for (final name in nodes.expand((n) => n.photos).toSet()) {
      if (!there.contains(name) || await store.photoFile(name).exists()) continue;
      final photo = await _send(
        'GET',
        '/storage/v1/object/authenticated/photos/$uid/$name',
      );
      await store.writePhoto(name, photo.bodyBytes);
    }
    await replaceWithUndo(store, nodes);
    await store.setMeta('known_device', rows[0]['device_id'] as String);
    await store.setMeta('needs_choice', null);
    await store.setMeta(
      'last_backup',
      '${DateTime.parse(rows[0]['created_at'] as String).millisecondsSinceEpoch}',
    );
    return nodes.where((n) => !n.isFolder && !n.inTrash).length;
  }

  // ── 자동 백업 점검 ────────────────────────────────────────

  Future<bool> _online() async {
    for (final u in ['$_url/auth/v1/health', 'https://www.gstatic.com/generate_204']) {
      try {
        await _http
            .get(Uri.parse(u), headers: u.startsWith(_url) ? {'apikey': _key} : null)
            .timeout(const Duration(seconds: 10));
        return true;
      } on Exception {
        continue;
      }
    }
    return false;
  }

  /// 앱을 열 때와 뒤에서 주기적으로 부른다. 알림이 필요하면 종류를 돌려준다.
  Future<Notice?> tick() async {
    if (!await signedIn) return null;
    final now = nowMs();
    int read(String? v) => int.tryParse(v ?? '') ?? 0;
    if (!await _online()) {
      final last = read(await store.meta('last_online'));
      return now - last >= backupEvery.inMilliseconds
          ? await _oncePerDay(Notice.offline)
          : null;
    }
    await store.setMeta('last_online', '$now');
    final last = read(await store.meta('last_backup'));
    if (now - last < backupEvery.inMilliseconds) return null;
    try {
      await backup();
      return Notice.clear;
    } on OtherBackupExists {
      return _oncePerDay(Notice.choose);
    } on ServerError catch (e) {
      if (await store.meta('backup_lock') != null) return null;
      await store.setMeta('last_error', e.message);
      return _oncePerDay(e.signedOut ? Notice.signedOut : Notice.failed);
    } on Exception catch (e) {
      // 도중에 연결이 끊긴 경우. 다음 점검 때 다시 한다.
      if (e is! SocketException && e is! http.ClientException) {
        await store.setMeta('last_error', '연결이 불안정해서 백업하지 못했어요');
      }
      return null;
    }
  }

  Future<Notice?> _oncePerDay(Notice n) async {
    final last = int.tryParse(await store.meta('notice_${n.name}') ?? '') ?? 0;
    if (nowMs() - last < const Duration(hours: 24).inMilliseconds) return null;
    await store.setMeta('notice_${n.name}', '${nowMs()}');
    return n;
  }
}

enum Notice {
  offline('인터넷에 연결해 주세요', '3일 넘게 인터넷에 연결되지 않아 메모를 백업하지 못했어요.'),
  failed('백업하지 못했어요', '앱의 백업 화면에서 이유를 확인해 주세요.'),
  signedOut('백업 로그인이 풀렸어요', '앱의 백업 화면에서 다시 로그인해 주세요.'),
  choose('백업 방법을 골라주세요', '서버에 다른 백업이 있어요. 복원할지 새로 백업할지 골라주세요.'),
  clear('', '');

  const Notice(this.title, this.body);
  final String title;
  final String body;
}
