import 'dart:math' as math;

import 'package:flutter/material.dart';

/// Keeps scrollables bounded while preventing desktop forms/cards from spanning
/// the entire window. On phones it uses the full available width unchanged.
class ResponsiveBody extends StatelessWidget {
  final Widget child;
  final double maxWidth;
  const ResponsiveBody({super.key, required this.child, this.maxWidth = 1200});
  @override
  Widget build(BuildContext context) => LayoutBuilder(
    builder: (context, box) => Align(
      alignment: Alignment.topCenter,
      child: SizedBox(
        width: math.min(box.maxWidth, maxWidth),
        height: box.hasBoundedHeight ? box.maxHeight : null,
        child: child,
      ),
    ),
  );
}

class ResponsiveForm extends StatelessWidget {
  final Widget child;
  const ResponsiveForm({super.key, required this.child});
  @override
  Widget build(BuildContext context) => LayoutBuilder(
    builder: (context, box) => SingleChildScrollView(
      padding: EdgeInsets.zero,
      child: ConstrainedBox(
        constraints: BoxConstraints(minHeight: math.max(0, box.maxHeight)),
        child: Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 520),
            child: child,
          ),
        ),
      ),
    ),
  );
}

class AdaptiveMenu extends StatelessWidget {
  final List<Widget> children;
  final EdgeInsetsGeometry padding;
  const AdaptiveMenu({
    super.key,
    required this.children,
    this.padding = const EdgeInsets.all(20),
  });
  bool _action(Widget w) =>
      w is Card ||
      w is ElevatedButton ||
      w is SizedBox && w.child is ElevatedButton;
  @override
  Widget build(BuildContext context) => LayoutBuilder(
    builder: (context, box) {
      if (box.maxWidth < 900) {
        return ListView(padding: padding, children: children);
      }
      final first = children.indexWhere(_action),
          last = children.lastIndexWhere(_action);
      if (first < 0) return ListView(padding: padding, children: children);
      final scale = MediaQuery.textScalerOf(context).scale(16) / 16;
      return ListView(
        padding: padding,
        children: [
          ...children.take(first),
          GridView.count(
            shrinkWrap: true,
            physics: const NeverScrollableScrollPhysics(),
            crossAxisCount: box.maxWidth >= 1100 ? 3 : 2,
            crossAxisSpacing: 16,
            mainAxisSpacing: 16,
            mainAxisExtent: 190 * scale,
            children: children.where(_action).toList(),
          ),
          ...children.skip(last + 1),
        ],
      );
    },
  );
}
