import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mi_app/screens/login_page.dart';
import 'package:mi_app/screens/registro_page.dart';
import 'package:mi_app/screens/usuario_page.dart';

void main() {
  for (final size in [
    const Size(320, 480),
    const Size(768, 800),
    const Size(1440, 900),
    const Size(2560, 1440),
  ]) {
    testWidgets(
      'login and registration fit ${size.width} px without stretching or overflow',
      (tester) async {
        await tester.binding.setSurfaceSize(size);
        addTearDown(() => tester.binding.setSurfaceSize(null));
        await tester.pumpWidget(const MaterialApp(home: LoginPage()));
        await tester.pumpAndSettle();
        expect(tester.takeException(), isNull);
        final width = tester.getSize(find.byType(TextField).first).width;
        expect(width, lessThanOrEqualTo(520));
        if (size.width >= 900) {
          final heading = tester.getRect(
            find.byKey(const ValueKey('login-heading')),
          );
          final email = tester.getRect(find.byType(TextField).first);
          expect(email.top - heading.bottom, inInclusiveRange(20, 45));
          expect(heading.left, email.left);
        }
        await tester.ensureVisible(find.text('Registrarse'));
        await tester.pumpAndSettle();
        await tester.tap(find.text('Registrarse'));
        await tester.pumpAndSettle();
        expect(find.byType(RegistroPage), findsOneWidget);
        expect(tester.takeException(), isNull);
        await tester.pumpWidget(const SizedBox());
      },
    );
    testWidgets('user navigation adapts at ${size.width} px', (tester) async {
      await tester.binding.setSurfaceSize(size);
      addTearDown(() => tester.binding.setSurfaceSize(null));
      await tester.pumpWidget(const MaterialApp(home: UsuarioPage()));
      await tester.pumpAndSettle();
      expect(find.text('Ver productos'), findsOneWidget);
      expect(tester.takeException(), isNull);
      if (size.width >= 1000) expect(find.byType(GridView), findsOneWidget);
      await tester.pumpWidget(const SizedBox());
    });
  }
}
