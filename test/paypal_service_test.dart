import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:mi_app/services/paypal_service.dart';
import 'package:mi_app/sqlhelper.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  setUp(() => SharedPreferences.setMockInitialValues({}));
  const orderResponse = {
    'orderId': 'ORDER123',
    'status': 'PAYER_ACTION_REQUIRED',
    'approvalUrl': 'https://www.sandbox.paypal.com/checkoutnow?token=ORDER123',
  };
  const checkout = {
    'checkoutId': 'checkout',
    'token': 'token',
    'orderId': 'ORDER123',
    'amount': '1250.00',
  };
  const completed = {
    'orderId': 'ORDER123',
    'status': 'COMPLETED',
    'captureId': 'CAPTURE123',
    'amount': '1250.00',
    'currency': 'MXN',
  };

  test('calcula centavos sin acumular error de punto flotante', () {
    final items = [
      {'producto_id': 1, 'precio': 0.1, 'cantidad': 3},
      {'producto_id': 2, 'precio': 12.34, 'cantidad': 100},
    ];
    expect(SQLHelper.totalCarritoCentavos(items), 123430);
    expect(
      SQLHelper.montoPaypal(SQLHelper.totalCarritoCentavos(items)),
      '1234.30',
    );
    expect(
      SQLHelper.firmaCarrito(items),
      SQLHelper.firmaCarrito(items.reversed.toList()),
    );
    expect(
      SQLHelper.firmaCarrito([
        {...items.first, 'cantidad': 4},
        items.last,
      ]),
      isNot(SQLHelper.firmaCarrito(items)),
    );
  });

  test('recupera identidad de checkout tras error de red', () async {
    final bodies = <Map<String, dynamic>>[];
    final tokens = <String?>[];
    final client = MockClient((request) async {
      bodies.add(jsonDecode(request.body) as Map<String, dynamic>);
      tokens.add(request.headers['X-Checkout-Token']);
      if (bodies.length == 1) throw http.ClientException('timeout');
      return http.Response(jsonEncode(orderResponse), 200);
    });
    await http.runWithClient(() async {
      await expectLater(
        PaypalService.crearOrden(1, '1250.00', 'cart'),
        throwsA(isA<PaypalException>()),
      );
      final pending = await PaypalService.pending(1);
      expect(pending, isNotNull);
      final created = await PaypalService.crearOrden(1, '1250.00', 'cart');
      expect(created['orderId'], 'ORDER123');
      expect(bodies[0]['checkoutId'], bodies[1]['checkoutId']);
      expect(tokens[0], tokens[1]);
      expect(created.containsKey('access_token'), isFalse);
    }, () => client);
  });

  test(
    'captura solo acepta COMPLETED con IDs, monto y moneda correctos',
    () async {
      final client = MockClient(
        (_) async => http.Response(jsonEncode(completed), 200),
      );
      final payment = await http.runWithClient(
        () => PaypalService.capturarOrden(checkout),
        () => client,
      );
      expect(payment.captureId, 'CAPTURE123');
      expect(payment.amount, '1250.00');
    },
  );

  for (final change in [
    {'status': 'PENDING'},
    {'status': 'APPROVED'},
    {'status': 'FAILED'},
    {'orderId': 'OTHER'},
    {'captureId': ''},
    {'amount': '1.00'},
    {'currency': 'USD'},
  ]) {
    test('rechaza captura incorrecta: $change', () async {
      final client = MockClient(
        (_) async => http.Response(jsonEncode({...completed, ...change}), 200),
      );
      await http.runWithClient(
        () => expectLater(
          PaypalService.capturarOrden(checkout),
          throwsA(isA<PaypalException>()),
        ),
        () => client,
      );
    });
  }

  test(
    'cancelación borra pendiente solamente después de confirmación del backend',
    () async {
      final client = MockClient(
        (request) async => http.Response(
          jsonEncode(
            request.url.path.endsWith('create-order')
                ? orderResponse
                : {'status': 'CANCELLED'},
          ),
          200,
        ),
      );
      await http.runWithClient(() async {
        final created = await PaypalService.crearOrden(1, '1250.00', 'cart');
        await PaypalService.cancelarOrden(1, created);
        expect(await PaypalService.pending(1), isNull);
      }, () => client);
    },
  );

  test(
    'cancelación con error conserva orden para verificar sin otro pago',
    () async {
      final client = MockClient(
        (request) async => request.url.path.endsWith('create-order')
            ? http.Response(jsonEncode(orderResponse), 200)
            : http.Response('{"error":"VERIFY_PAYMENT_FIRST"}', 409),
      );
      await http.runWithClient(() async {
        final created = await PaypalService.crearOrden(1, '1250.00', 'cart');
        await expectLater(
          PaypalService.cancelarOrden(1, created),
          throwsA(isA<PaypalException>()),
        );
        expect((await PaypalService.pending(1))?['orderId'], 'ORDER123');
      }, () => client);
    },
  );

  test('cambiar carrito conserva pendiente y evita crear otra orden', () async {
    var calls = 0;
    final client = MockClient((_) async {
      calls++;
      return http.Response(jsonEncode(orderResponse), 200);
    });
    await http.runWithClient(() async {
      await PaypalService.crearOrden(1, '1250.00', 'original');
      await expectLater(
        PaypalService.crearOrden(1, '1250.00', 'changed'),
        throwsA(isA<PaypalException>()),
      );
      expect(calls, 1);
      expect((await PaypalService.pending(1))?['signature'], 'original');
    }, () => client);
  });
}
