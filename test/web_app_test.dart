import 'dart:convert';
import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:mi_app/main.dart';
import 'package:mi_app/services/app_backend.dart';
import 'package:mi_app/services/gestopago_service.dart';
import 'package:mi_app/sqlhelper.dart';

void main() {
  if (kIsWeb) {
    reportTestException = (details, description) {
      Zone.current.handleUncaughtError(
        Exception('${details.exceptionAsString()}\n$description'),
        details.stack ?? StackTrace.empty,
      );
    };
  }
  for (final role in [2, 1]) {
    testWidgets(
      'Web password + email OTP opens server-authorized ${role == 1 ? 'administrator' : 'user'} without SQLite or SMTP',
      (tester) async {
        SharedPreferences.setMockInitialValues({});
        final calls = <String>[];
        var verified = false;
        http.Response handler(http.Request req) {
          calls.add('${req.method} ${req.url.path}');
          Object data = {};
          if (req.url.path == '/app/auth/login') {
            expect(req.body, contains('FixturePassword123!'));
            data = {
              'id': 7,
              'correo': 'web@example.com',
              'role_id': role,
              'challengeId': 'b' * 64,
            };
          } else if (req.url.path == '/auth/verify-code') {
            expect(jsonDecode(req.body)['code'], '123456');
            verified = true;
            data = {
              'token': 'sga_${'a' * 64}',
              'userId': 7,
              'email': 'web@example.com',
              'scope': 'catalog:read',
            };
          } else if (req.url.path == '/app/profile') {
            expect(verified, true);
            expect(req.headers['Authorization'], 'Bearer sga_${'a' * 64}');
            data = {
              'id': 7,
              'nombre': 'Usuario Web',
              'correo': 'web@example.com',
              'role_id': role,
            };
          } else if (req.url.path == '/app/rpc/obtenerUsuariosConRol') {
            data = {'result': []};
          } else if (req.url.path == '/auth/logout') {
            data = {'status': 'ok'};
          } else {
            fail('Unexpected request ${req.url.path}');
          }
          return http.Response(
            jsonEncode(data),
            200,
            headers: {'content-type': 'application/json; charset=utf-8'},
          );
        }

        AppBackend.client = MockClient((request) async => handler(request));
        GestopagoService.clientFactory = () =>
            MockClient((request) async => handler(request));
        SQLHelper.cerrarSesion();
        await tester.binding.setSurfaceSize(const Size(1440, 900));
        addTearDown(() => tester.binding.setSurfaceSize(null));
        await tester.pumpWidget(const MyApp());
        await tester.pumpAndSettle();
        await tester.enterText(find.byType(TextField).at(0), 'web@example.com');
        await tester.enterText(
          find.byType(TextField).at(1),
          'FixturePassword123!',
        );
        await tester.tap(find.widgetWithText(ElevatedButton, 'Iniciar sesión'));
        await tester.pumpAndSettle();
        expect(find.text('Verificar inicio de sesión'), findsOneWidget);
        expect(SQLHelper.usuarioActualId, isNull);
        expect(AppBackend.token, isNull);
        await tester.enterText(find.byType(TextField), '123456');
        await tester.tap(find.text('Verificar y entrar'));
        await tester.pumpAndSettle();
        expect(SQLHelper.usuarioActualId, 7);
        expect(
          find.text(role == 1 ? 'Panel administrador' : 'Usuario'),
          findsOneWidget,
        );
        expect(calls.where((c) => c.endsWith('/app/auth/login')).length, 1);
        expect(calls.where((c) => c.endsWith('/auth/login-code')).length, 0);
        expect(tester.takeException(), isNull);
        await tester.pumpWidget(const SizedBox());
        SQLHelper.cerrarSesion();
        AppBackend.client.close();
        GestopagoService.clientFactory = http.Client.new;
      },
      skip: !kIsWeb,
    );
  }
}
