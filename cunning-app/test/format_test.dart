import 'package:cunning_paper/format.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';

/// | 가 커서 자리.
TextEditingValue v(String s) => TextEditingValue(
  text: s.replaceFirst('|', ''),
  selection: TextSelection.collapsed(offset: s.indexOf('|')),
);
String show(TextEditingValue x) =>
    x.text.replaceRange(x.selection.baseOffset, x.selection.baseOffset, '|');

String type(String before, String after) =>
    show(const ListContinuer().formatEditUpdate(v(before), v(after)));

void main() {
  test('버튼으로 서식을 넣고, 바꾸고, 뺀다', () {
    expect(show(applyKind(v('가\n나|\n다'), LineKind.item)), '가\n• 나|\n다');
    expect(show(applyKind(v('• 나|'), LineKind.detail)), '   – 나|');
    expect(show(applyKind(v('• 나|'), LineKind.item)), '나|');
    expect(show(applyKind(v('|'), LineKind.heading)), '■ |');
    expect(show(applyKind(v('|나'), LineKind.item)), '• |나');
    expect(
      applyKind(const TextEditingValue(text: '끝'), LineKind.item).text,
      '• 끝',
    );
  });

  test('여러 줄을 골라 한꺼번에', () {
    const x = TextEditingValue(
      text: '가\n\n나',
      selection: TextSelection(baseOffset: 0, extentOffset: 4),
    );
    expect(applyKind(x, LineKind.item).text, '• 가\n\n• 나');
  });

  test('구분선은 글자를 지우지 않는다', () {
    const d = '──────────';
    expect(show(applyKind(v('가|나\n다'), LineKind.divider)), '가나\n$d\n|다');
    expect(show(applyKind(v('가\n|'), LineKind.divider)), '가\n$d\n|');
    expect(show(applyKind(v('가\n• |'), LineKind.divider)), '가\n$d\n|');
    expect(show(applyKind(v('$d|\n나'), LineKind.divider)), '$d\n$d\n|나');
    expect(show(applyKind(v('$d|'), LineKind.item)), '$d|');
  });

  test('엔터로 항목이 이어지고, 빈 항목에서 끝난다', () {
    expect(type('• 가|', '• 가\n|'), '• 가\n• |');
    expect(type('   – 가|', '   – 가\n|'), '   – 가\n   – |');
    expect(type('• 가\n   – |', '• 가\n   – \n|'), '• 가\n• |');
    expect(type('• 가\n• |', '• 가\n• \n|'), '• 가\n|');
    expect(type('■ 가|', '■ 가\n|'), '■ 가\n|');
    expect(type('가|', '가\n|'), '가\n|');
  });

  test('기호 바로 뒤에서 지우면 기호가 통째로 지워진다', () {
    expect(type('• |가', '•|가'), '|가');
    expect(type('   – |', '   –|'), '|');
    expect(type('• 가|', '• |'), '• |');
  });

  test('미리보기에는 기호와 구분선이 없다', () {
    expect(plainLines('──────────\n■ 사용 전\n\n• 확인'), ['사용 전', '확인']);
  });
}
