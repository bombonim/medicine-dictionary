import 'dart:io';

import 'package:cunning_paper/main.dart';
import 'package:cunning_paper/pages.dart';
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

  testWidgets('키보드가 올라와도 입력칸이 보인다', (t) async {
    await start(t);
    await t.tap(find.text('메모'));
    await settle(t);
    // 삼성 키보드처럼 화면의 40%를 가린다.
    t.view.viewInsets = const FakeViewPadding(bottom: 930);
    t.view.padding = const FakeViewPadding(top: 90);
    await settle(t);
    final searchTop = t.getRect(find.byKey(const Key('search'))).top;
    expect(t.getRect(find.byKey(const Key('search'))).bottom, lessThanOrEqualTo(760 - 310));
    for (final k in ['title', 'alias']) {
      final r = t.getRect(find.byKey(Key(k)));
      expect(r.top, greaterThan(80), reason: k);
      expect(r.bottom, lessThan(searchTop), reason: k);
    }
    await t.enterText(find.byKey(const Key('title')), '에디슨');
    await shot(t, 'keyboard');
    // 긴 내용을 쓸 때도 커서가 있는 줄이 검색창 위에 있어야 한다.
    await t.showKeyboard(find.byKey(const Key('body')));
    await t.enterText(
      find.byKey(const Key('body')),
      List.generate(30, (i) => '줄 $i').join('\n'),
    );
    await settle(t);
    final editable = t.state<EditableTextState>(
      find.descendant(
        of: find.byKey(const Key('body')),
        matching: find.byType(EditableText),
      ),
    );
    final render = editable.renderEditable;
    final caret = render.localToGlobal(
      render.getLocalRectForCaret(editable.textEditingValue.selection.extent).bottomLeft,
    );
    expect(caret.dy, lessThan(searchTop));
    expect(caret.dy, greaterThan(80));
    await shot(t, 'keyboard_long');
    await t.pump(const Duration(seconds: 1));
    await settle(t);
  });

  testWidgets('사진이 있는 메모는 목록과 검색에 미리보기가 나온다', (t) async {
    await start(t);
    await t.runAsync(() async {
      n['pl']!.photos = [
        await s.addPhoto(picture()),
        await s.addPhoto(picture(300, 300, 200)),
      ];
      await s.save(n['pl']!);
    });
    await t.tap(find.text('혈액검사'));
    await settle(t);
    await t.tap(find.text('Catalyst One'));
    await settle(t);
    expect(find.byType(PhotoThumb), findsOneWidget);
    await shot(t, 'thumb_list');
    await t.enterText(find.byKey(const Key('search')), 'pl');
    await settle(t);
    expect(
      find.descendant(of: find.byType(SearchResults), matching: find.byType(PhotoThumb)),
      findsOneWidget,
    );
    await shot(t, 'thumb_search');
    await t.tap(find.text('PL').last);
    await settle(t);
    await t.tap(find.bySemanticsLabel('사진 1 크게 보기'));
    await settle(t);
    expect(find.byType(PhotoPage), findsOneWidget);
  });

  testWidgets('서식 버튼으로 쓰고, 보기 화면에 서식대로 나온다', (t) async {
    await start(t);
    await t.tap(find.text('메모'));
    await settle(t);
    t.view.viewInsets = const FakeViewPadding(bottom: 930);
    await t.enterText(find.byKey(const Key('title')), '수술도구 준비');
    await t.tap(find.text('소제목'));
    await settle(t);
    final body = find.byKey(const Key('body'));
    TextEditingController c() => t.widget<TextField>(body).controller!;
    Future<void> type(String s) async {
      final x = c().value;
      final at = x.selection.baseOffset;
      t.testTextInput.updateEditingValue(
        TextEditingValue(
          text: x.text.replaceRange(at, at, s),
          selection: TextSelection.collapsed(offset: at + s.length),
        ),
      );
      await t.pump();
    }

    await type('사용 전');
    await type('\n');
    await t.tap(find.text('항목'));
    await t.pump();
    await type('멸균 확인');
    await type('\n');
    await t.tap(find.text('세부내용'));
    await t.pump();
    await type('포장 날짜 보기');
    await type('\n');
    await type('인디케이터 색 확인');
    await t.tap(find.text('구분선'));
    await t.pump();
    await type('끝나면 세척');
    await settle(t);
    await shot(t, 'format_edit');
    expect(
      c().text,
      '■ 사용 전\n• 멸균 확인\n   – 포장 날짜 보기\n   – 인디케이터 색 확인\n──────────\n끝나면 세척',
    );
    t.view.resetViewInsets();
    await t.tap(find.text('완료'));
    await settle(t);
    expect(find.text('포장 날짜 보기'), findsOneWidget);
    expect(find.byType(Divider), findsOneWidget);
    await shot(t, 'format_view');
    expect(s.search('인디케이터').single.snippet, '인디케이터 색 확인');
    await t.pump(const Duration(seconds: 1));
  });
}
