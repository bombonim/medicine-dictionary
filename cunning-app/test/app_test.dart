import 'dart:io';

import 'package:cunning_paper/main.dart';
import 'package:cunning_paper/server.dart';
import 'package:cunning_paper/store.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import 'helper.dart';

/// SHOTS=폴더, FONTS=폴더 를 주면 화면을 그림으로 남긴다.
final shots = Platform.environment['SHOTS'];
final fonts = Platform.environment['FONTS'];

void main() {
  late Store s;
  late Map<String, Node> n;

  Future<void> settle(WidgetTester t) async {
    for (var i = 0; i < 4; i++) {
      await t.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 20)));
      await t.pump(const Duration(milliseconds: 400));
    }
  }

  Future<void> shot(WidgetTester t, String name) async {
    if (shots == null) return;
    await expectLater(find.byType(MaterialApp), matchesGoldenFile('$shots/$name.png'));
  }

  Future<void> start(WidgetTester t, {bool empty = false}) async {
    await t.runAsync(() async {
      if (fonts != null) {
        for (final (family, file) in [
          ('K', 'Pretendard-Regular.ttf'),
          ('MaterialIcons', 'MaterialIcons-Regular.otf'),
        ]) {
          final bytes = await File('$fonts/$file').readAsBytes();
          await (FontLoader(family)..addFont(Future.value(ByteData.sublistView(bytes)))).load();
        }
      }
      s = await tempStore();
      if (!empty) n = await sample(s);
    });
    t.view.physicalSize = const Size(1080, 2280);
    t.view.devicePixelRatio = 3;
    addTearDown(t.view.reset);
    await t.pumpWidget(
      CunningApp(store: s, server: Server(s), autoCheck: false, fontFamily: 'K'),
    );
    await settle(t);
  }

  testWidgets('검색해서 메모를 열고, 뒤로 오면 결과로 돌아온다', (t) async {
    await start(t);
    await shot(t, 'home');
    await t.enterText(find.byKey(const Key('search')), 'pl');
    await settle(t);
    expect(find.text('혈액검사 > Catalyst One > PL'), findsOneWidget);
    await shot(t, 'search');
    await t.tap(find.text('PL'));
    await settle(t);
    expect(find.textContaining('공복 채혈'), findsOneWidget);
    expect(find.byKey(const Key('search')), findsOneWidget);
    await shot(t, 'memo');
    await t.binding.handlePopRoute();
    await settle(t);
    expect(find.text('혈액검사 > Catalyst One > PL'), findsOneWidget);
    await t.tap(find.text('혈액검사 > Catalyst One > PL'));
    await settle(t);
    expect(find.text('ALT'), findsOneWidget);
    await shot(t, 'folder');
    await t.tap(find.text('혈액검사'));
    await settle(t);
    expect(find.text('Catalyst One'), findsOneWidget);
  });

  testWidgets('카테고리와 메모를 만들면 자동으로 저장된다', (t) async {
    await start(t, empty: true);
    await t.tap(find.text('카테고리'));
    await settle(t);
    await t.enterText(find.byType(TextField).last, '수술 준비');
    await t.tap(find.text('저장'));
    await settle(t);
    await t.tap(find.text('수술 준비'));
    await settle(t);
    await t.tap(find.text('메모'));
    await settle(t);
    await t.enterText(find.byKey(const Key('title')), '체크리스트');
    await t.enterText(find.byKey(const Key('body')), '수액 준비');
    await shot(t, 'edit');
    await t.pump(const Duration(seconds: 1));
    await settle(t);
    expect(s.pathText(s.search('수액').single.node), '수술 준비 > 체크리스트');
    await t.enterText(find.byKey(const Key('body')), '수액 준비 완료');
    await t.binding.handlePopRoute(); // 완료를 누르지 않고 바로 뒤로
    await settle(t);
    await t.runAsync(s.reload);
    expect(s.search('체크').single.node.body, '수액 준비 완료');
    expect(s.live.where((x) => !x.isFolder).length, 1);
    await t.pump(const Duration(seconds: 1));
  });

  testWidgets('지우기와 되돌리기, 백업 화면, 휴지통', (t) async {
    await start(t);
    await t.tap(find.byTooltip('혈액검사 메뉴'));
    await settle(t);
    await t.tap(find.text('지우기'));
    await settle(t);
    expect(find.textContaining('안에 든 3개'), findsOneWidget);
    await t.tap(find.widgetWithText(FilledButton, '지우기'));
    await settle(t);
    expect(find.text('혈액검사'), findsNothing);
    await shot(t, 'deleted');
    await t.tap(find.text('되돌리기'));
    await settle(t);
    expect(find.text('혈액검사'), findsOneWidget);
    await t.runAsync(() => s.trashNode(n['drug']!));
    await t.tap(find.byTooltip('백업과 휴지통'));
    await settle(t);
    await shot(t, 'backup');
    await t.scrollUntilVisible(find.text('휴지통 1개'), 200,
        scrollable: find.byType(Scrollable).last);
    await t.tap(find.text('휴지통 1개'));
    await settle(t);
    expect(find.text('약물'), findsOneWidget);
    expect(find.textContaining('30일 뒤'), findsOneWidget);
  });

  testWidgets('글자를 크게 해도 화면이 깨지지 않는다', (t) async {
    t.platformDispatcher.textScaleFactorTestValue = 1.8;
    addTearDown(t.platformDispatcher.clearTextScaleFactorTestValue);
    await start(t);
    await t.tap(find.text('혈액검사'));
    await settle(t);
    await t.enterText(find.byKey(const Key('search')), 'pl');
    await settle(t);
    await shot(t, 'large');
  });
}
