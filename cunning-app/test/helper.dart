import 'dart:io';
import 'dart:typed_data';

import 'package:cunning_paper/store.dart';
import 'package:image/image.dart' as img;
import 'package:sqflite_common_ffi/sqflite_ffi.dart';

Future<Store> tempStore() async {
  sqfliteFfiInit();
  final dir = await Directory.systemTemp.createTemp('cunning');
  return Store.open(dir.path, factory: databaseFactoryFfiNoIsolate);
}

/// 혈액검사 > Catalyst One > PL / ALT, 약물 > 항생제 > 주사제 > 세파졸린
Future<Map<String, Node>> sample(Store s) async {
  final blood = await s.add(isFolder: true, title: '혈액검사');
  final cat = await s.add(isFolder: true, title: 'Catalyst One', parentId: blood.id);
  final pl = await s.add(
    isFolder: false,
    title: 'PL',
    parentId: cat.id,
    alias: '췌장염, 리파아제',
    body: '개와 고양이 기준이 달라요.\n공복 채혈 권장',
  );
  final alt = await s.add(isFolder: false, title: 'ALT', parentId: cat.id, body: '간 수치');
  final drug = await s.add(isFolder: true, title: '약물');
  final anti = await s.add(isFolder: true, title: '항생제', parentId: drug.id);
  final inj = await s.add(isFolder: true, title: '주사제', parentId: anti.id);
  final cef = await s.add(
    isFolder: false,
    title: '세파졸린',
    parentId: inj.id,
    body: 'sample 용량 메모',
  );
  return {
    'blood': blood, 'cat': cat, 'pl': pl, 'alt': alt,
    'drug': drug, 'anti': anti, 'inj': inj, 'cef': cef,
  };
}

Uint8List picture([int w = 2400, int h = 1200, int shade = 90]) {
  final im = img.Image(width: w, height: h);
  img.fill(im, color: img.ColorRgb8(shade, 140, 110));
  return img.encodeJpg(im);
}
