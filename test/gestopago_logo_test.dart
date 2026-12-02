import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';
import 'package:mi_app/models/servicio_logo_model.dart';
import 'package:mi_app/models/servicio_gestopago_model.dart';
import 'package:mi_app/services/gestopago_repository.dart';
import 'package:mi_app/services/gestopago_service.dart';
import 'package:mi_app/services/gestopago_logo_service.dart';
import 'package:mi_app/screens/servicios_page.dart';
import 'package:mi_app/widgets/servicio_logo.dart';
import 'package:mi_app/sqlhelper.dart';

final png = File('backend/test/fixtures/service-logo.png').readAsBytesSync();
// Synthetic legacy-access fixture, generated locally; never a provider credential.
final access = 'sgp_${'a' * 64}';
http.Response jsonResponse(Object value, int status) => http.Response(
  jsonEncode(value),
  status,
  headers: {'content-type': 'application/json; charset=utf-8'},
);
void main() {
  sqfliteFfiInit();
  databaseFactory = databaseFactoryFfi;
  late Database db;
  late GestopagoRepository repo;
  setUp(() async {
    GestopagoService.cerrarSesion();
    db = await databaseFactoryFfi.openDatabase(inMemoryDatabasePath);
    await GestopagoRepository.crearTablas(db);
    repo = GestopagoRepository(db);
  });
  tearDown(() async {
    GestopagoService.cerrarSesion();
    await db.close();
  });

  test(
    'valida PNG y dimensiones; guarda un logo por idServicio sin duplicados',
    () async {
      expect(esLogoServicioValido(png), true);
      expect(
        esLogoServicioValido(
          Uint8List.fromList(utf8.encode('<html>error</html>')),
        ),
        false,
      );
      final huge = Uint8List.fromList(png);
      ByteData.sublistView(huge).setUint32(16, 100000);
      expect(esLogoServicioValido(huge), false);
      await repo.guardarLogo(79, png, DateTime.utc(2026, 10, 13));
      await repo.guardarLogo(79, png, DateTime.utc(2026, 10, 14));
      expect((await db.query('servicios_gestopago_logos')).length, 1);
      expect((await repo.consultarLogo(79))!.bytes, png);
      expect(await repo.consultarLogo(80), isNull);
      await expectLater(
        repo.guardarLogo(79, huge, DateTime.now()),
        throwsFormatException,
      );
      expect((await repo.consultarLogo(79))!.bytes, png);
    },
  );
  test('HTTP usa sesión de la app y ruta por proveedor; rechaza HTML y solicita una vez por servicio', () async {
    var calls = 0;
    final service = GestopagoService(
      client: MockClient((request) async {
        if (request.url.path.endsWith('/session')) {
          return jsonResponse({'userId': 2, 'scope': 'catalog:read'}, 200);
        }
        calls++;
        expect(request.url.path, '/services/logos/79.png');
        expect(request.headers['Authorization'], 'Bearer $access');
        return http.Response.bytes(
          png,
          200,
          headers: {'content-type': 'image/png'},
        );
      }),
    );
    await service.activarAcceso(2, access);
    final logos = GestopagoLogoService(repository: repo, service: service);
    final loaded = await Future.wait([
      logos.obtener(79, 2),
      logos.obtener(79, 2),
      logos.obtener(79, 2),
    ]);
    expect(loaded.every((image) => image != null), true);
    expect(calls, 1);
    expect(await logos.obtener(79, 2), png);
    expect(calls, 1);
    final offline = GestopagoService(
      client: MockClient((_) async => throw http.ClientException('offline')),
    );
    expect(
      await GestopagoLogoService(
        repository: repo,
        service: offline,
      ).obtener(79, 2),
      png,
    );
    offline.dispose();
    service.dispose();
  });
  test('fallo de imagen conserva caché y ausencia usa respaldo sin repetir la petición', () async {
    var calls = 0;
    final service = GestopagoService(
      client: MockClient((request) async {
        if (request.url.path.endsWith('/session')) {
          return jsonResponse({'userId': 2, 'scope': 'catalog:read'}, 200);
        }
        calls++;
        return http.Response('<html>not a png</html>', 200);
      }),
    );
    await service.activarAcceso(2, access);
    final logos = GestopagoLogoService(repository: repo, service: service);
    expect(await logos.obtener(88, 2), isNull);
    expect(await logos.obtener(88, 2), isNull);
    expect(calls, 1);
    await repo.guardarLogo(
      79,
      png,
      DateTime.now().subtract(const Duration(days: 8)),
    );
    expect(await logos.obtener(79, 2), png);
    await Future<void>.delayed(const Duration(milliseconds: 50));
    expect((await repo.consultarLogo(79))!.bytes, png);
    expect(
      await service
          .obtenerLogo(2, 79)
          .then<Object>((_) => 'unexpected', onError: (_) => 'invalid'),
      'invalid',
    );
    service.dispose();
  });
  test(
    'migración 7→8 conserva catálogo y carrito, y crea solo la caché de logos',
    () async {
      final directory = await Directory.systemTemp.createTemp(
        'services_logos_migration_',
      );
      final previousPath = await databaseFactoryFfi.getDatabasesPath();
      await databaseFactoryFfi.setDatabasesPath(directory.path);
      final old = await databaseFactoryFfi.openDatabase(
        '${directory.path}/mi_app.db',
        options: OpenDatabaseOptions(
          version: 7,
          onCreate: (db, _) async {
            await db.execute(
              'CREATE TABLE servicios_gestopago (idProducto INTEGER PRIMARY KEY, producto TEXT)',
            );
            await db.insert('servicios_gestopago', {
              'idProducto': 1,
              'producto': 'Conservar',
            });
            await db.execute(
              'CREATE TABLE carrito (id INTEGER PRIMARY KEY, cantidad INTEGER)',
            );
            await db.insert('carrito', {'id': 1, 'cantidad': 3});
          },
        ),
      );
      await old.close();
      try {
        final upgraded = await SQLHelper.db();
        expect(await upgraded.getVersion(), 8);
        expect(
          (await upgraded.query('servicios_gestopago')).single['producto'],
          'Conservar',
        );
        expect((await upgraded.query('carrito')).single['cantidad'], 3);
        expect(await upgraded.query('servicios_gestopago_logos'), isEmpty);
        await upgraded.close();
      } finally {
        await databaseFactoryFfi.setDatabasesPath(previousPath);
        await directory.delete(recursive: true);
      }
    },
  );
  testWidgets(
    'lista y detalle muestran logo del mismo servicio, comparten descarga y no se desbordan',
    (tester) async {
      var calls = 0;
      final service = GestopagoService(
        client: MockClient((request) async {
          if (request.url.path.endsWith('/session')) {
            return jsonResponse({'userId': 2, 'scope': 'catalog:read'}, 200);
          }
          calls++;
          return http.Response.bytes(png, 200);
        }),
      );
      await service.activarAcceso(2, access);
      final today = DateTime.now().toUtc();
      await tester.runAsync(
        () => repo.sincronizar(
          CatalogoGestopago(
            productos: [1, 2]
                .map(
                  (id) => ServicioGestopago.fromJson({
                    'idProducto': id,
                    'idServicio': 79,
                    'servicio': 'Proveedor de prueba',
                    'producto': 'Servicio $id',
                    'idCatTipoServicio': 5,
                    'precio': 100,
                    'tipoFront': 1,
                  }),
                )
                .toList(),
            fetchedAt: today,
            syncAfter: today.add(const Duration(days: 1)),
            completo: true,
            desactualizado: false,
          ),
        ),
      );
      await tester.runAsync(() async {
        await tester.pumpWidget(
          MaterialApp(
            home: ServiciosPage(
              repository: repo,
              service: service,
              userId: 2,
              categoriaInicial: 5,
            ),
          ),
        );
        await Future<void>.delayed(const Duration(milliseconds: 300));
        await tester.pump();
        await Future<void>.delayed(const Duration(milliseconds: 200));
      });
      await tester.pumpAndSettle();
      expect(find.byType(ServicioLogo), findsNWidgets(2));
      expect(find.byType(Image), findsNWidgets(2));
      expect(calls, 1);
      await tester.tap(find.text('Servicio 1'));
      await tester.pumpAndSettle();
      expect(find.text('Detalle del servicio'), findsOneWidget);
      final logo = tester.widget<ServicioLogo>(find.byType(ServicioLogo).last);
      expect(logo.idServicio, 79);
      expect(logo.size, 144);
      expect(calls, 1);
      expect(tester.takeException(), isNull);
      await tester.pumpWidget(const SizedBox.shrink());
      service.dispose();
    },
  );
  testWidgets('logo ausente usa icono de respaldo sin excepción', (
    tester,
  ) async {
    await tester.pumpWidget(
      const MaterialApp(
        home: Scaffold(
          body: ServicioLogo(
            idServicio: 79,
            nombre: 'Proveedor',
            logos: null,
            userId: null,
          ),
        ),
      ),
    );
    await tester.pumpAndSettle();
    expect(find.byIcon(Icons.miscellaneous_services), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
}
