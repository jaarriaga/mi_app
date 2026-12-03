import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:mi_app/models/pedido_digital_model.dart';
import 'package:mi_app/models/servicio_gestopago_model.dart';
import 'package:mi_app/screens/compra_servicio_page.dart';
import 'package:mi_app/screens/resultado_servicio_page.dart';
import 'package:mi_app/screens/pedidos_digitales_page.dart';
import 'package:mi_app/services/gestopago_service.dart';
import 'package:mi_app/services/pedidos_digitales_service.dart';

const id = '12345678-1234-4234-8234-123456789012';
final access = 'sga_${'a' * 64}';
http.Response response(Object value, [int status = 200]) => http.Response(
  jsonEncode(value),
  status,
  headers: {'content-type': 'application/json; charset=utf-8'},
);
Map<String, dynamic> order([String state = 'QUOTED']) => {
  'id': id,
  'product': 'Recarga de prueba',
  'service': 'Proveedor',
  'state': state,
  'environment': 'sandbox',
  'simulated': true,
  'currency': 'MXN',
  'amount': '102.00',
  'baseAmount': '100.00',
  'feeAmount': '2.00',
  'application': {'telefono': '5555555551'},
  if (state == 'SUCCEEDED') 'transactionId': 'SIM001',
};
Future<GestopagoService> connection(
  FutureOr<http.Response> Function(http.Request) handler,
) async {
  final service = GestopagoService(
    client: MockClient((request) async {
      if (request.url.path == '/auth/verify-code') {
        return response({
          'token': access,
          'userId': 2,
          'email': 'usuario@example.com',
          'scope': 'catalog:read',
        });
      }
      return handler(request);
    }),
  );
  await service.verificarInicioSesion(
    userId: 2,
    email: 'usuario@example.com',
    challengeId: 'b' * 64,
    code: '000000',
  );
  return service;
}

void main() {
  setUp(GestopagoService.cerrarSesion);
  tearDown(GestopagoService.cerrarSesion);
  test('autorización de prueba exige pago confirmado y diez dígitos; DEMO conserva los IDs del proveedor', () {
    final paid = {
      ...order('MANUAL_REVIEW'),
      'mode': 'simulated',
      'paymentStatus': 'COMPLETED',
      'captureId': 'SYNTHETICCAPTURE',
      'receipt': {
        'version': 1,
        'testAuthorization': '1234567890',
        'serviceType': 'Recarga telefónica',
        'legend': 'Leyenda sintética del catálogo.',
        'legendSource': 'catalog',
      },
    };
    expect(PedidoDigital.fromJson(paid).autorizacionPrueba, '1234567890');
    expect(
      PedidoDigital.fromJson({...paid, 'captureId': null}).autorizacionPrueba,
      isNull,
    );
    expect(
      PedidoDigital.fromJson({...paid, 'paymentStatus': 'PENDING'})
          .leyendaServicio,
      isNull,
    );
    expect(
      PedidoDigital.fromJson({
        ...paid,
        'receipt': {'version': 1, 'testAuthorization': '123'},
      }).autorizacionPrueba,
      isNull,
    );
    final demo = PedidoDigital.fromJson({
      ...paid,
      'mode': 'demo',
      'simulated': false,
      'authorization': '000456',
    });
    expect(demo.autorizacionPrueba, isNull);
    expect(demo.datos['authorization'], '000456');
    expect(PedidoDigital.fromJson(order()).autorizacionPrueba, isNull);
  });
  for (final size in [const Size(390, 844), const Size(1280, 900)]) {
    testWidgets(
      'historial muestra autorización y leyenda persistidas en $size sin nuevos pagos',
      (tester) async {
        tester.view.physicalSize = size;
        tester.view.devicePixelRatio = 1;
        addTearDown(tester.view.resetPhysicalSize);
        addTearDown(tester.view.resetDevicePixelRatio);
        final paid = {
          ...order('MANUAL_REVIEW'),
          'mode': 'simulated',
          'paymentStatus': 'COMPLETED',
          'captureId': 'SYNTHETICCAPTURE',
          'providerStatus': 'REQUIRES_REVIEW',
          'receipt': {
            'version': 1,
            'testAuthorization': '1234567890',
            'serviceType': 'Recarga telefónica',
            'legend': 'Para aclaraciones, consulta los canales oficiales del proveedor. Conserva este comprobante. Texto sintético de prueba.',
            'legendSource': 'catalog',
          },
        };
        final service = await connection((request) {
          expect(request.method, 'GET');
          return request.url.path.endsWith(id)
              ? response(paid)
              : response({
                  'orders': [paid],
                  'nextCursor': null,
                });
        });
        addTearDown(service.dispose);
        await tester.pumpWidget(
          MaterialApp(home: PedidosDigitalesPage(userId: 2, conexion: service)),
        );
        await tester.pumpAndSettle();
        await tester.tap(find.text('Recarga de prueba'));
        await tester.pumpAndSettle();
        await tester.scrollUntilVisible(
          find.text('Número de autorización (prueba): 1234567890'),
          200,
          scrollable: find.byType(Scrollable).first,
        );
        expect(
          find.text('Número de autorización (prueba): 1234567890'),
          findsOneWidget,
        );
        expect(
          find.textContaining('Autorización Gestopago DEMO:'),
          findsNothing,
        );
        expect(find.text('Verificar pago y continuar'), findsNothing);
        await tester.scrollUntilVisible(
          find.textContaining('Texto sintético de prueba.'),
          150,
          scrollable: find.byType(Scrollable).first,
        );
        expect(find.text('Recarga telefónica'), findsOneWidget);
        expect(
          find.textContaining('Texto sintético de prueba.'),
          findsOneWidget,
        );
        expect(tester.takeException(), isNull);
        await tester.tap(find.byIcon(Icons.refresh));
        await tester.pumpAndSettle();
        expect(
          find.textContaining('Texto sintético de prueba.'),
          findsOneWidget,
        );
      },
    );
  }
  for (final fixed in [true, false]) {
    testWidgets(
      'formulario simulado del catálogo guardado: ${fixed ? 'referencia con precio fijo' : 'referencia e importe de práctica'}',
      (tester) async {
        final quoted = {
          ...order(),
          'mode': 'simulated',
          'product': 'Servicio de práctica',
        };
        var quotes = 0;
        final service = await connection((request) {
          if (request.url.path == '/digital-orders/products/50') {
            expect(request.method, 'GET');
            return response({
              'available': true,
              'mode': 'simulated',
              'simulated': true,
              'catalogAmount': '100.00',
              'simulationCatalog': {
                'stale': true,
                'fetchedAt': '2026-10-23T01:25:47.419Z',
              },
              'policy': {
                'input': 'reference',
                'pricing': fixed ? 'catalog-price' : 'practice-amount',
                'simulationOnly': true,
                'referenceNumericOnly': false,
                'referenceMinLength': 1,
                'referenceMaxLength': 100,
                'merchantFeeCents': 0,
              },
            });
          }
          if (request.method == 'POST') {
            expect(request.url.path, '/digital-orders');
            final body = jsonDecode(request.body) as Map;
            expect(body['productId'], 50);
            expect(body['application'], {
              'referencia': 'PRUEBA-001',
              if (!fixed) 'montoPago': '50.00',
            });
            quotes++;
            return response(quoted, 201);
          }
          expect(request.url.path, '/digital-orders/$id');
          return response(quoted);
        });
        addTearDown(service.dispose);
        await tester.pumpWidget(
          MaterialApp(
            home: CompraServicioPage(
              userId: 2,
              conexion: service,
              servicio: const ServicioGestopago(
                idProducto: 50,
                idServicio: 79,
                idCatTipoServicio: 10,
                tipoFront: 1,
                servicio: 'Proveedor de práctica',
                producto: 'Servicio de práctica',
                precio: 100,
              ),
            ),
          ),
        );
        await tester.pumpAndSettle();
        expect(find.textContaining('Formulario de práctica.'), findsNothing);
        expect(find.textContaining('simulado'), findsNothing);
        expect(find.textContaining('simulación'), findsNothing);
        final inputs = find.byType(TextFormField);
        expect(inputs, findsNWidgets(fixed ? 2 : 3));
        await tester.enterText(inputs.at(0), 'PRUEBA-001');
        await tester.enterText(inputs.at(1), 'PRUEBA-001');
        if (!fixed) await tester.enterText(inputs.at(2), '50.00');
        FocusManager.instance.primaryFocus?.unfocus();
        tester.testTextInput.hide();
        await tester.pumpAndSettle();
        await tester.scrollUntilVisible(
          find.text('Revisar cotización'),
          200,
          scrollable: find.byType(Scrollable).first,
        );
        await tester.pumpAndSettle();
        await tester.tap(find.text('Revisar cotización'));
        await tester.pumpAndSettle();
        expect(quotes, 1);
        expect(find.text('Abrir PayPal Sandbox'), findsOneWidget);
        expect(find.textContaining('Servicio simulado'), findsNothing);
        await tester.scrollUntilVisible(
          find.text('Abrir PayPal Sandbox'),
          200,
          scrollable: find.byType(Scrollable).first,
        );
        expect(find.text('Abrir PayPal Sandbox'), findsOneWidget);
      },
    );
  }
  // Synthetic API fixtures only; no provider requests or payments.
  testWidgets(
    'incidencia sintética: filtro pagadas sin confirmar y detalle sin IDs inventados',
    (tester) async {
      final incident = {
        ...order('MANUAL_REVIEW'),
        'mode': 'demo',
        'simulated': false,
        'paymentStatus': 'COMPLETED',
        'captureId': 'CAPSYNTHETIC',
        'paypalOrderId': 'ORDERSYNTHETIC',
        'upc': 'DSYNTHETIC123',
        'providerStatus': 'REQUIRES_REVIEW',
        'code': '04',
        'message': 'Parámetros inválidos',
        'transactionId': null,
        'authorization': '-1',
        'createdAt': '2026-11-26T12:00:00Z',
      };
      final paths = <String>[];
      final service = await connection((req) {
        expect(req.method, 'GET');
        paths.add(req.url.toString());
        return req.url.path.endsWith(id)
            ? response(incident)
            : response({
                'orders': [incident],
                'nextCursor': null,
              });
      });
      addTearDown(service.dispose);
      await tester.pumpWidget(
        MaterialApp(home: PedidosDigitalesPage(userId: 2, conexion: service)),
      );
      await tester.pumpAndSettle();
      await tester.tap(find.widgetWithText(ChoiceChip, 'En revisión'));
      await tester.pumpAndSettle();
      expect(paths.last, contains('filter=incidents'));
      expect(find.textContaining('En revisión'), findsWidgets);
      await tester.tap(find.text('Recarga de prueba'));
      await tester.pumpAndSettle();
      expect(find.text('PayPal Sandbox: Confirmado'), findsOneWidget);
      expect(find.textContaining('Gestopago: En revisión'), findsOneWidget);
      await tester.scrollUntilVisible(
        find.textContaining('Captura PayPal: CAPSYNTHETIC'),
        200,
        scrollable: find.byType(Scrollable).first,
      );
      expect(
        find.textContaining('Captura PayPal: CAPSYNTHETIC'),
        findsOneWidget,
      );
      expect(
        find.textContaining('ID de transacción Gestopago DEMO:'),
        findsNothing,
      );
      expect(find.textContaining('Autorización Gestopago DEMO:'), findsNothing);
      expect(find.text('Verificar pago y continuar'), findsNothing);
    },
  );
  testWidgets(
    'revisión administrativa sintética muestra eventos de solo lectura',
    (tester) async {
      final service = await connection((req) {
        expect(req.method, 'GET');
        expect(req.url.path, '/digital-orders/review/$id');
        return response({
          ...order('MANUAL_REVIEW'),
          'mode': 'demo',
          'simulated': false,
          'paymentStatus': 'COMPLETED',
          'captureId': 'CAPSYNTHETIC',
          'providerStatus': 'REQUIRES_REVIEW',
          'code': '05',
          'events': [
            {
              'operation': 'sendTx',
              'createdAt': '2026-11-26T12:00:00Z',
              'httpStatus': 200,
              'code': '05',
              'message': 'Origen Valido',
            },
          ],
        });
      });
      addTearDown(service.dispose);
      await tester.pumpWidget(
        MaterialApp(
          home: ResultadoServicioPage(
            userId: 2,
            orderId: id,
            conexion: service,
            revision: true,
          ),
        ),
      );
      await tester.pumpAndSettle();
      await tester.scrollUntilVisible(
        find.textContaining('HTTP: 200 · Código: 05'),
        200,
        scrollable: find.byType(Scrollable).first,
      );
      expect(find.textContaining('Origen Valido'), findsOneWidget);
      expect(find.text('Verificar pago y continuar'), findsNothing);
      expect(find.text('Cancelar compra'), findsNothing);
    },
  );
  test('acepta DEMO explícito y conserva órdenes simuladas históricas', () {
    final demo = PedidoDigital.fromJson({
      ...order('SUCCEEDED'),
      'mode': 'demo',
      'simulated': false,
      'code': '01',
      'message': 'Operación realizada con exito',
    });
    expect(demo.esDemo, true);
    expect(demo.entorno, 'Gestopago DEMO');
    expect(demo.descripcionEstado, contains('aceptada por Gestopago DEMO'));
    expect(PedidoDigital.fromJson(order()).esDemo, false);
    for (final invalid in [
      {...order(), 'mode': 'live'},
      {...order(), 'mode': 'demo'},
      {...order(), 'mode': 'simulated', 'simulated': false},
    ]) {
      expect(() => PedidoDigital.fromJson(invalid), throwsFormatException);
    }
  });
  testWidgets(
    'DEMO muestra teléfono fijo sin permitir editarlo ni llamar al proveedor',
    (tester) async {
      final service = await connection((request) {
        expect(request.method, 'GET');
        return response({
          'available': true,
          'mode': 'demo',
          'simulated': false,
          'fixedTelephone': '5555555551',
          'catalogAmount': '10.00',
          'policy': {'input': 'phone', 'merchantFeeCents': 0},
        });
      });
      addTearDown(service.dispose);
      await tester.pumpWidget(
        MaterialApp(
          home: CompraServicioPage(
            userId: 2,
            conexion: service,
            servicio: const ServicioGestopago(
              idProducto: 582,
              idServicio: 133,
              idCatTipoServicio: 2,
              tipoFront: 1,
              servicio: 'Demo',
              producto: 'Caso autorizado',
              precio: 10,
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(
        find.textContaining('Gestopago DEMO y PayPal Sandbox'),
        findsOneWidget,
      );
      final inputs = tester
          .widgetList<TextFormField>(find.byType(TextFormField))
          .toList();
      expect(inputs.length, 2);
      for (final input in inputs) {
        expect(input.controller!.text, '5555555551');
      }
      expect(
        tester
            .widgetList<TextField>(find.byType(TextField))
            .every((input) => input.readOnly),
        true,
      );
    },
  );
  testWidgets(
    'comprobante DEMO muestra código, TEXTO e IDs reales sin efectuar POST',
    (tester) async {
      final service = await connection((request) {
        expect(request.method, 'GET');
        return response({
          ...order('SUCCEEDED'),
          'mode': 'demo',
          'simulated': false,
          'code': '01',
          'message': 'Operación realizada con exito',
          'transactionId': '000123',
          'authorization': '000456',
        });
      });
      addTearDown(service.dispose);
      await tester.pumpWidget(
        MaterialApp(
          home: ResultadoServicioPage(
            userId: 2,
            orderId: id,
            conexion: service,
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(
        find.textContaining('PRUEBA: PayPal Sandbox. Gestopago DEMO.'),
        findsOneWidget,
      );
      await tester.scrollUntilVisible(
        find.textContaining('ID de transacción Gestopago DEMO: 000123'),
        200,
        scrollable: find.byType(Scrollable).first,
      );
      expect(find.textContaining('Código Gestopago DEMO: 01'), findsOneWidget);
      expect(
        find.textContaining(
          'Respuesta del servicio: Operación realizada con exito',
        ),
        findsOneWidget,
      );
      expect(
        find.textContaining('Autorización Gestopago DEMO: 000456'),
        findsOneWidget,
      );
    },
  );
  testWidgets(
    'simulación muestra el formulario con precio guardado sin exigir actualización',
    (tester) async {
      final service = await connection((request) {
        expect(request.method, 'GET');
        return response({
          'available': true,
          'mode': 'simulated',
          'simulated': true,
          'catalogAmount': '10.00',
          'simulationCatalog': {
            'fetchedAt': '2026-10-23T01:25:47.419Z',
            'stale': true,
          },
          'policy': {'input': 'phone', 'merchantFeeCents': 0},
        });
      });
      addTearDown(service.dispose);
      await tester.pumpWidget(
        MaterialApp(
          home: CompraServicioPage(
            userId: 2,
            conexion: service,
            servicio: const ServicioGestopago(
              idProducto: 582,
              idServicio: 133,
              idCatTipoServicio: 2,
              tipoFront: 1,
              servicio: 'Telcel',
              producto: 'Recarga de prueba',
              precio: 10,
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(
        find.textContaining(
          'Esta simulación usa el precio del catálogo guardado',
        ),
        findsNothing,
      );
      expect(find.byType(TextFormField), findsNWidgets(2));
      expect(find.text('Revisar cotización'), findsOneWidget);
      expect(
        find.textContaining('Actualiza el catálogo antes de cotizar'),
        findsNothing,
      );
    },
  );
  test(
    'usa la sesión del servidor, envía datos sin precio y admite HTTP 201/202',
    () async {
      var count = 0;
      final service = await connection((request) {
        count++;
        expect(request.headers['Authorization'], 'Bearer $access');
        if (request.url.path == '/digital-orders') {
          expect(request.headers['Idempotency-Key'], id);
          expect(jsonDecode(request.body), {
            'productId': 1,
            'application': {'telefono': '5555555551'},
          });
          return response(order(), 201);
        }
        expect(request.url.path, '/digital-orders/$id/confirm-payment');
        return response(order('PAID'), 202);
      });
      addTearDown(service.dispose);
      final api = PedidosDigitalesService(service);
      expect(
        (await api.crear(2, 1, {'telefono': '5555555551'}, id)).importe,
        '102.00',
      );
      expect((await api.verificar(2, id)).procesando, true);
      expect(count, 2);
    },
  );
  test('sesión ausente y cambio de servidor no envían el token', () async {
    final service = await connection(
      (_) => throw StateError('No debe enviar solicitudes'),
    );
    addTearDown(service.dispose);
    final otherServer = GestopagoService(
      baseUrl: 'http://other.invalid',
      client: MockClient(
        (_) => throw StateError('No enviar token a otro servidor'),
      ),
    );
    addTearDown(otherServer.dispose);
    await expectLater(
      otherServer.solicitudDigital(2, 'digital-orders'),
      throwsA(isA<GestopagoException>()),
    );
    GestopagoService.cerrarSesion();
    await expectLater(
      service.solicitudDigital(2, 'digital-orders'),
      throwsA(isA<GestopagoException>()),
    );
  });
  test(
    'logout durante una solicitud invalida su respuesta y no mezcla cuentas',
    () async {
      final pending = Completer<http.Response>();
      final service = await connection((_) => pending.future);
      addTearDown(service.dispose);
      final result = service.solicitudDigital(2, 'digital-orders');
      GestopagoService.cerrarSesion();
      pending.complete(response({'orders': []}));
      await expectLater(result, throwsA(isA<GestopagoException>()));
    },
  );
  test(
    'errores digitales conservan el código 404 y el historial usa cursor',
    () async {
      final service = await connection((request) {
        if (request.url.path.endsWith(id)) {
          return response({'error': 'DIGITAL_ORDER_NOT_FOUND'}, 404);
        }
        expect(request.url.queryParameters['cursor'], 'abc_DEF-123');
        return response({
          'orders': [order()],
          'nextCursor': null,
        });
      });
      addTearDown(service.dispose);
      final api = PedidosDigitalesService(service);
      await expectLater(
        api.consultar(2, id),
        throwsA(
          isA<GestopagoException>().having(
            (e) => e.code,
            'code',
            'DIGITAL_ORDER_NOT_FOUND',
          ),
        ),
      );
      final page = await api.historial(2, cursor: 'abc_DEF-123');
      expect(page.ordenes.single.id, id);
      expect(page.siguiente, null);
    },
  );
  test(
    'modelo rechaza producción, simulación ausente y respuestas ambiguas',
    () {
      for (final json in [
        {...order(), 'environment': 'live'},
        {...order(), 'simulated': false},
        {...order(), 'amount': 102},
        {...order(), 'state': 'COMPLETED'},
      ]) {
        expect(() => PedidoDigital.fromJson(json), throwsFormatException);
      }
      expect(
        RegExp(r'^[a-f0-9-]{36}$')
            .hasMatch(PedidosDigitalesService.nuevaSolicitud()),
        true,
      );
      expect(
        PedidoDigital.fromJson(order('UNKNOWN')).descripcionEstado,
        contains('No repitas'),
      );
    },
  );
  testWidgets('producto no configurado no permite cotizar ni pagar', (
    tester,
  ) async {
    final service = await connection(
      (_) => response({
        'available': false,
        'reason': 'DIGITAL_PRODUCT_NOT_CONFIGURED',
      }),
    );
    addTearDown(service.dispose);
    await tester.pumpWidget(
      MaterialApp(
        home: CompraServicioPage(
          userId: 2,
          conexion: service,
          servicio: const ServicioGestopago(
            idProducto: 1,
            idServicio: 79,
            idCatTipoServicio: 2,
            tipoFront: 1,
            servicio: 'Proveedor',
            producto: 'Recarga',
            precio: 100,
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.textContaining('confirmar sus reglas'), findsOneWidget);
    expect(find.text('Revisar cotización'), findsNothing);
  });
  testWidgets(
    'formulario valida confirmación del teléfono antes de solicitar una orden',
    (tester) async {
      final service = await connection((request) {
        expect(request.method, 'GET');
        return response({
          'available': true,
          'catalogAmount': '100',
          'policy': {'input': 'phone', 'merchantFeeCents': 200},
        });
      });
      addTearDown(service.dispose);
      await tester.pumpWidget(
        MaterialApp(
          home: CompraServicioPage(
            userId: 2,
            conexion: service,
            servicio: const ServicioGestopago(
              idProducto: 1,
              idServicio: 79,
              idCatTipoServicio: 2,
              tipoFront: 1,
              servicio: 'Proveedor',
              producto: 'Recarga',
              precio: 100,
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      await tester.enterText(find.byType(TextFormField).at(0), '5555555551');
      await tester.enterText(find.byType(TextFormField).at(1), '5555555552');
      await tester.ensureVisible(find.text('Revisar cotización'));
      await tester.tap(find.text('Revisar cotización'));
      await tester.pumpAndSettle();
      expect(find.text('Los datos no coinciden'), findsOneWidget);
    },
  );
  testWidgets(
    'pantalla verifica, consulta estado persistido y muestra comprobante simulado',
    (tester) async {
      var state = 'QUOTED', posts = 0;
      final service = await connection((request) {
        if (request.method == 'POST') {
          posts++;
          state = 'PAID';
          return response(order(state), 202);
        }
        return response(order(state));
      });
      addTearDown(service.dispose);
      await tester.pumpWidget(
        MaterialApp(
          home: ResultadoServicioPage(
            userId: 2,
            orderId: id,
            conexion: service,
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text('Total: \$102.00 MXN'), findsOneWidget);
      await tester.ensureVisible(find.text('Verificar pago y continuar'));
      await tester.tap(find.text('Verificar pago y continuar'));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 100));
      expect(posts, 1);
      state = 'SUCCEEDED';
      await tester.pump(const Duration(seconds: 4));
      await tester.pumpAndSettle();
      expect(find.textContaining('Registro finalizado'), findsOneWidget);
      expect(find.textContaining('SIM001'), findsNothing);
      await tester.pumpWidget(const SizedBox());
    },
  );
  testWidgets(
    'pago confirmado termina en revisión sin mostrar identificadores de proveedor ni repetir pagos',
    (tester) async {
      var state = 'QUOTED', posts = 0, gets = 0;
      Map<String, dynamic> receipt() => {
        ...order(state),
        'mode': 'simulated',
        if (state != 'QUOTED') ...{
          'paymentStatus': 'COMPLETED',
          'captureId': 'CAPREVIEW',
          'providerStatus': state == 'MANUAL_REVIEW'
              ? 'REQUIRES_REVIEW'
              : 'PENDING',
        },
      };
      final service = await connection((request) {
        if (request.method == 'POST') {
          expect(request.url.path, '/digital-orders/$id/confirm-payment');
          posts++;
          state = 'PAID';
          return response(receipt(), 202);
        }
        gets++;
        return response(receipt());
      });
      addTearDown(service.dispose);
      await tester.pumpWidget(
        MaterialApp(
          home: ResultadoServicioPage(
            userId: 2,
            orderId: id,
            conexion: service,
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.textContaining('simulado'), findsNothing);
      await tester.ensureVisible(find.text('Verificar pago y continuar'));
      await tester.tap(find.text('Verificar pago y continuar'));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 100));
      state = 'MANUAL_REVIEW';
      await tester.pump(const Duration(seconds: 4));
      await tester.pumpAndSettle();
      expect(find.text('En revisión'), findsOneWidget);
      expect(find.text('PayPal Sandbox: Confirmado'), findsOneWidget);
      expect(
        find.textContaining('la entrega aún no está confirmada'),
        findsOneWidget,
      );
      expect(find.textContaining('Autorización Gestopago'), findsNothing);
      expect(find.text('Verificar pago y continuar'), findsNothing);
      await tester.pump(const Duration(seconds: 30));
      expect(posts, 1);
      expect(gets, 2);
      await tester.pumpWidget(const SizedBox());
    },
  );
  testWidgets(
    'historial se recupera del servidor en una nueva instancia del servicio',
    (tester) async {
      final initial = await connection(
        (_) => response({
          'orders': [order('SUCCEEDED')],
          'nextCursor': null,
        }),
      );
      initial.dispose();
      final reopened = GestopagoService(
        client: MockClient(
          (_) async => response({
            'orders': [order('SUCCEEDED')],
            'nextCursor': null,
          }),
        ),
      );
      addTearDown(reopened.dispose);
      await tester.pumpWidget(
        MaterialApp(home: PedidosDigitalesPage(userId: 2, conexion: reopened)),
      );
      await tester.pumpAndSettle();
      expect(find.text('Recarga de prueba'), findsOneWidget);
      expect(find.textContaining('Registro finalizado'), findsOneWidget);
    },
  );
}
