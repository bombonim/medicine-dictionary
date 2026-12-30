import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

/// 메모 서식. 줄 앞의 기호로만 표시하므로 검색과 백업은 보통 글과 똑같이 다룬다.
enum LineKind {
  plain(''),
  heading('■ '),
  item('• '),
  detail('   – '),
  divider('──────────');

  const LineKind(this.mark);
  final String mark;

  static LineKind of(String line) {
    if (line.startsWith(heading.mark)) return heading;
    if (line.startsWith(item.mark)) return item;
    if (line.startsWith(detail.mark)) return detail;
    if (_dividerLine.hasMatch(line)) return divider;
    return plain;
  }
}

final _dividerLine = RegExp(r'^\s*─{3,}\s*$');

/// 기호를 뺀 글자.
String lineText(String line) => switch (LineKind.of(line)) {
  LineKind.divider => '',
  final k => line.substring(k.mark.length),
};

/// 목록 미리보기에 쓸, 구분선과 기호를 뺀 줄들.
List<String> plainLines(String body) => [
  for (final l in body.split('\n'))
    if (lineText(l).trim().isNotEmpty) lineText(l).trim(),
];

int _lineStart(String text, int at) =>
    at <= 0 ? 0 : text.lastIndexOf('\n', at - 1) + 1;

int _lineEnd(String text, int at) {
  final i = text.indexOf('\n', at);
  return i < 0 ? text.length : i;
}

/// 커서가 있는 줄(여러 줄을 골랐으면 모두)에 서식을 넣는다. 이미 같은 서식이면 뺀다.
TextEditingValue applyKind(TextEditingValue v, LineKind kind) {
  final text = v.text;
  final sel = v.selection.isValid
      ? v.selection
      : TextSelection.collapsed(offset: text.length);
  final start = _lineStart(text, sel.start);
  final end = _lineEnd(text, sel.end);
  final lines = text.substring(start, end).split('\n');

  if (kind == LineKind.divider) {
    final after = end < text.length ? text.substring(end + 1) : '';
    final here = text.substring(_lineStart(text, sel.end), end);
    // 빈 줄이나 기호만 있는 줄이면 그 자리에, 아니면 다음 줄에 넣는다.
    final reuse =
        LineKind.of(here) != LineKind.divider && lineText(here).trim().isEmpty;
    final before = reuse
        ? text.substring(0, _lineStart(text, sel.end))
        : '${text.substring(0, end)}\n';
    final head = '$before${kind.mark}\n';
    return TextEditingValue(
      text: '$head$after',
      selection: TextSelection.collapsed(offset: head.length),
    );
  }

  final off = lines.every((l) => LineKind.of(l) == kind);
  final out = [
    for (final l in lines)
      if (LineKind.of(l) == LineKind.divider ||
          (lines.length > 1 && l.trim().isEmpty))
        l
      else
        off ? lineText(l) : '${kind.mark}${lineText(l)}',
  ].join('\n');
  final rest = text.length - sel.end;
  final result = text.replaceRange(start, end, out);
  return TextEditingValue(
    text: result,
    selection: TextSelection.collapsed(
      offset: (result.length - rest).clamp(start, result.length),
    ),
  );
}

/// 항목에서 엔터를 치면 다음 항목을 이어주고, 빈 항목에서 엔터를 치면 서식을 끝낸다.
/// 기호 바로 뒤에서 지우면 기호를 통째로 지운다.
class ListContinuer extends TextInputFormatter {
  const ListContinuer();

  @override
  TextEditingValue formatEditUpdate(
    TextEditingValue old,
    TextEditingValue now,
  ) {
    final c = now.selection.baseOffset;
    if (!now.selection.isCollapsed || c < 0) return now;

    final added =
        '\n'.allMatches(now.text).length - '\n'.allMatches(old.text).length;
    if (added == 1 && c > 0 && now.text[c - 1] == '\n') {
      final start = _lineStart(now.text, c - 1);
      final line = now.text.substring(start, c - 1);
      final kind = LineKind.of(line);
      if (kind != LineKind.item && kind != LineKind.detail) return now;
      if (lineText(line).trim().isEmpty) {
        final next = kind == LineKind.detail ? LineKind.item.mark : '';
        return TextEditingValue(
          text: now.text.replaceRange(start, c, next),
          selection: TextSelection.collapsed(offset: start + next.length),
        );
      }
      return TextEditingValue(
        text: now.text.replaceRange(c, c, kind.mark),
        selection: TextSelection.collapsed(offset: c + kind.mark.length),
      );
    }

    final o = old.selection.baseOffset;
    if (old.selection.isCollapsed &&
        o > 0 &&
        c == o - 1 &&
        now.text == old.text.replaceRange(o - 1, o, '')) {
      final start = _lineStart(old.text, o);
      final kind = LineKind.of(
        old.text.substring(start, _lineEnd(old.text, o)),
      );
      if (kind.mark.isNotEmpty && old.text.substring(start, o) == kind.mark) {
        return TextEditingValue(
          text: old.text.replaceRange(start, o, ''),
          selection: TextSelection.collapsed(offset: start),
        );
      }
    }
    return now;
  }
}

/// 쓰는 동안에도 소제목은 굵게, 기호와 구분선은 옅게 보여준다.
class FormattedController extends TextEditingController {
  FormattedController({super.text});

  @override
  TextSpan buildTextSpan({
    required BuildContext context,
    TextStyle? style,
    required bool withComposing,
  }) {
    final faint = TextStyle(color: Theme.of(context).colorScheme.outline);
    const bold = TextStyle(fontWeight: FontWeight.w700);
    final composing = withComposing && value.isComposingRangeValid
        ? value.composing
        : TextRange.empty;
    final spans = <TextSpan>[];

    // 입력 중인 한글의 밑줄이 서식 때문에 사라지지 않게 나눠서 그린다.
    void put(int from, int to, TextStyle? s) {
      final cuts = {
        from,
        to,
        if (composing.isValid) ...[
          composing.start.clamp(from, to),
          composing.end.clamp(from, to),
        ],
      }.toList()..sort();
      for (var i = 0; i + 1 < cuts.length; i++) {
        final inside =
            composing.isValid &&
            cuts[i] >= composing.start &&
            cuts[i + 1] <= composing.end;
        spans.add(
          TextSpan(
            text: text.substring(cuts[i], cuts[i + 1]),
            style: inside
                ? (s ?? const TextStyle()).copyWith(
                    decoration: TextDecoration.underline,
                  )
                : s,
          ),
        );
      }
    }

    var at = 0;
    while (at < text.length) {
      final end = _lineEnd(text, at);
      final next = end < text.length ? end + 1 : end;
      final kind = LineKind.of(text.substring(at, end));
      final mark = kind == LineKind.divider ? end : at + kind.mark.length;
      put(at, mark, faint);
      put(mark, next, kind == LineKind.heading ? bold : null);
      at = next;
    }
    return TextSpan(style: style, children: spans);
  }
}

class FormatBar extends StatelessWidget {
  const FormatBar({super.key, required this.onPick});
  final void Function(LineKind) onPick;

  @override
  Widget build(BuildContext context) => SingleChildScrollView(
    scrollDirection: Axis.horizontal,
    padding: const EdgeInsets.symmetric(horizontal: 8),
    child: Row(
      children: [
        for (final (kind, icon, label) in const [
          (LineKind.heading, Icons.title, '소제목'),
          (LineKind.item, Icons.format_list_bulleted, '항목'),
          (LineKind.detail, Icons.subdirectory_arrow_right, '세부내용'),
          (LineKind.divider, Icons.horizontal_rule, '구분선'),
        ])
          TextButton.icon(
            onPressed: () => onPick(kind),
            style: TextButton.styleFrom(
              padding: const EdgeInsets.symmetric(horizontal: 10),
            ),
            icon: Icon(icon, size: 18),
            label: Text(label),
          ),
      ],
    ),
  );
}

/// 다 쓴 메모를 서식대로 보여준다.
class FormattedBody extends StatelessWidget {
  const FormattedBody(this.body, {super.key});
  final String body;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final base = theme.textTheme.bodyLarge!.copyWith(height: 1.6);
    final faint = base.copyWith(color: theme.colorScheme.onSurfaceVariant);
    Widget bullet(String mark, String text, double indent) => Padding(
      padding: EdgeInsets.only(left: indent),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          SelectionContainer.disabled(child: Text('$mark  ', style: faint)),
          Expanded(child: Text(text, style: base)),
        ],
      ),
    );
    return SelectionArea(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          for (final (i, line) in body.split('\n').indexed)
            switch (LineKind.of(line)) {
              LineKind.heading => Padding(
                padding: EdgeInsets.only(top: i == 0 ? 0 : 8, bottom: 2),
                child: Semantics(
                  header: true,
                  child: Text(
                    lineText(line),
                    style: theme.textTheme.titleMedium?.copyWith(
                      fontWeight: FontWeight.w700,
                      height: 1.6,
                    ),
                  ),
                ),
              ),
              LineKind.item => bullet('•', lineText(line), 4),
              LineKind.detail => bullet('–', lineText(line), 24),
              LineKind.divider => const Divider(height: 28),
              LineKind.plain => Text(line, style: base),
            },
        ],
      ),
    );
  }
}
