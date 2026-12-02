import 'dart:convert';
import 'dart:async' show Completer;
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';
import 'package:mi_app/models/servicio_gestopago_model.dart';
import 'package:mi_app/services/gestopago_repository.dart';
import 'package:mi_app/services/gestopago_service.dart';
import 'package:mi_app/screens/servicios_page.dart';
import 'package:mi_app/screens/usuario_page.dart';
import 'package:mi_app/sqlhelper.dart';

http.Response jsonResponse(String body, int status) => http.Response(
  body,
  status,
  headers: {'content-type': 'application/json; charset=utf-8'},
);

// Synthetic legacy-access fixture, generated locally; never a provider credential.
final access = 'sgp_${'a' * 64}';
const automaticAccess =
    'sga_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
const challengeId =
    'cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc';
Map<String, dynamic> loginResult({
  int userId = 2,
  String email = 'usuario@example.com',
}) => {
  'token': automaticAccess,
  'userId': userId,
  'email': email,
  'scope': 'catalog:read',
};
Map<String, dynamic> item(int id, {String name = 'Recarga', int front = 1}) => {
  'idProducto': id,
  'idServicio': id < 3 ? 115 : 187,
  'servicio': id < 3 ? 'AT&T' : 'Agua',
  'producto': name,
  'idCatTipoServicio': id < 3 ? 3 : 15,
  'tipoFront': front,
  'precio': 100.0,
  'hasDigitoVerificador': false,
  'showAyuda': true,
  'tipoReferencia': 'a',
  'legend': 'Información & ayuda',
};
final instant = DateTime.utc(2026, 10, 9);
CatalogoGestopago catalog(
  List<int> ids, {
  bool complete = true,
  bool stale = false,
  int advance = 0,
  String name = 'Recarga',
}) => CatalogoGestopago(
  productos: ids
      .map((id) => ServicioGestopago.fromJson(item(id, name: name)))
      .toList(),
  fetchedAt: instant.add(Duration(days: advance)),
  syncAfter: instant.add(Duration(days: advance + 1)),
  completo: complete,
  desactualizado: stale,
);
Map<String, dynamic> jsonCatalog() => {
  'products': [item(1)],
  'total': 1,
  'complete': true,
  'stale': false,
  'fetchedAt': instant.toIso8601String(),
  'syncAfter': instant.add(const Duration(days: 1)).toIso8601String(),
  'invalidCount': 0,
  'conflictCount': 0,
};

void main() {
  sqfliteFfiInit();
  databaseFactory = databaseFactoryFfi;
  late Database database;
  late GestopagoRepository repository;
  setUp(() async {
    GestopagoService.cerrarSesion();
    database = await databaseFactoryFfi.openDatabase(inMemoryDatabasePath);
    await GestopagoRepository.crearTablas(database);
    repository = GestopagoRepository(database);
  });
  tearDown(() async {
    GestopagoService.cerrarSesion();
    await database.close();
  });

  test(
    'migración real 6→8 conserva usuarios, productos, carrito y pedidos',
    () async {
      final directory = await Directory.systemTemp.createTemp(
        'gestopago_migration_',
      );
      await databaseFactoryFfi.setDatabasesPath(directory.path);
      final path = '${directory.path}/mi_app.db';
      final old = await databaseFactoryFfi.openDatabase(
        path,
        options: OpenDatabaseOptions(
          version: 6,
          onCreate: (db, _) async {
            for (final table in ['user_app', 'producto', 'carrito', 'pedido']) {
              await db.execute(
                'CREATE TABLE $table (id INTEGER PRIMARY KEY, dato TEXT)',
              );
              await db.insert(table, {'id': 1, 'dato': 'conservar'});
            }
          },
        ),
      );
      await old.close();
      final previousFactory = databaseFactory;
      databaseFactory = databaseFactoryFfi;
      try {
        final upgraded = await SQLHelper.db();
        expect(await upgraded.getVersion(), 8);
        for (final table in ['user_app', 'producto', 'carrito', 'pedido']) {
          expect((await upgraded.query(table)).single['dato'], 'conservar');
        }
        expect(await upgraded.query('servicios_gestopago'), isEmpty);
        await upgraded.close();
      } finally {
        databaseFactory = previousFactory;
        await directory.delete(recursive: true);
      }
    },
  );
  test(
    'la sesión remota verificada activa el usuario y conserva el rol SQLite',
    () async {
      final directory = await Directory.systemTemp.createTemp(
        'services_login_',
      );
      final previousPath = await databaseFactoryFfi.getDatabasesPath();
      await databaseFactoryFfi.setDatabasesPath(directory.path);
      final local = await databaseFactoryFfi.openDatabase(
        '${directory.path}/mi_app.db',
        options: OpenDatabaseOptions(
          version: 7,
          onCreate: (db, _) async {
            await db.execute(
              'CREATE TABLE user_app (id INTEGER PRIMARY KEY, correo TEXT, role_id INTEGER, codigo_verificacion TEXT, codigo_expiracion TEXT)',
            );
            await db.insert('user_app', {
              'id': 2,
              'correo': 'usuario@example.com',
              'role_id': 2,
              'codigo_verificacion': 'old-code',
            });
          },
        ),
      );
      final service = GestopagoService(
        client: MockClient(
          (_) async => jsonResponse(jsonEncode(loginResult()), 200),
        ),
      );
      try {
        expect(
          await SQLHelper.confirmarInicioSesionServidor(
            2,
            'usuario@example.com',
          ),
          isNull,
        );
        await service.verificarInicioSesion(
          userId: 2,
          email: 'usuario@example.com',
          challengeId: challengeId,
          code: '123456',
        );
        expect(
          await SQLHelper.confirmarInicioSesionServidor(2, 'otro@example.com'),
          isNull,
        );
        expect(
          await SQLHelper.confirmarInicioSesionServidor(
            2,
            'usuario@example.com',
          ),
          2,
        );
        expect(SQLHelper.usuarioActualId, 2);
        expect(
          (await local.query('user_app')).single['codigo_verificacion'],
          isNull,
        );
      } finally {
        GestopagoService.cerrarSesion();
        SQLHelper.cerrarSesion();
        service.dispose();
        await local.close();
        await databaseFactoryFfi.setDatabasesPath(previousPath);
        await directory.delete(recursive: true);
      }
    },
  );
  test('sincroniza, actualiza sin duplicados y desactiva solo tras catálogo completo', () async {
    await repository.sincronizar(catalog([1, 2, 3]));
    await repository.sincronizar(
      catalog([1, 3], advance: 1, name: 'Actualizado'),
    );
    expect((await repository.consultar()).length, 2);
    expect((await repository.obtener(1))!.producto, 'Actualizado');
    expect((await repository.obtener(2))!.activo, false);
    await repository.sincronizar(catalog([2], advance: 2));
    expect((await repository.obtener(2))!.activo, true);
  });
  test(
    'catálogo vacío, parcial, stale o anterior conserva productos disponibles',
    () async {
      await repository.sincronizar(catalog([1, 2, 3], advance: 2));
      await repository.sincronizar(catalog([], advance: 3));
      await repository.sincronizar(catalog([1], complete: false, advance: 3));
      await repository.sincronizar(catalog([1], stale: true, advance: 4));
      await repository.sincronizar(catalog([1], advance: 1));
      expect((await repository.consultar()).length, 3);
    },
  );
  test(
    'consultas por categoría/proveedor/nombre paginadas y comodines literales',
    () async {
      await repository.sincronizar(catalog([1, 2, 3], name: 'Recarga 100%'));
      expect((await repository.consultar(categoria: 3)).length, 2);
      expect((await repository.consultar(proveedor: 187)).single.idProducto, 3);
      expect((await repository.consultar(busqueda: 'AT&T')).length, 2);
      expect((await repository.consultar(busqueda: '%')).length, 3);
      expect((await repository.consultar(busqueda: '_')).length, 0);
      expect((await repository.consultar(limit: 1, offset: 1)).length, 1);
      expect(await repository.necesitaActualizar(instant), false);
      expect(
        await repository.necesitaActualizar(
          instant.add(const Duration(days: 2)),
        ),
        true,
      );
    },
  );
  test(
    'rollback conserva catálogo si una actualización masiva falla',
    () async {
      await repository.sincronizar(catalog([1, 2]));
      final invalid = CatalogoGestopago(
        productos: [
          const ServicioGestopago(
            idProducto: 5,
            idServicio: 1,
            servicio: 'Inválido',
            producto: 'Inválido',
            idCatTipoServicio: 1,
            precio: -1,
          ),
        ],
        fetchedAt: instant.add(const Duration(days: 1)),
        syncAfter: instant.add(const Duration(days: 2)),
        completo: true,
      );
      await expectLater(
        repository.sincronizar(invalid),
        throwsA(isA<DatabaseException>()),
      );
      expect((await repository.consultar()).length, 2);
    },
  );
  test(
    'modelo distingue precio y comisión; rechaza respuestas inconsistentes',
    () {
      expect(ServicioGestopago.fromJson(item(1)).etiquetaImporte, 'Precio');
      expect(
        ServicioGestopago.fromJson(item(3, front: 2)).etiquetaImporte,
        'Comisión reportada',
      );
      expect(
        () => CatalogoGestopago.fromJson({...jsonCatalog(), 'total': 2}),
        throwsFormatException,
      );
      expect(
        () => CatalogoGestopago.fromJson({...jsonCatalog(), 'invalidCount': 1}),
        throwsFormatException,
      );
    },
  );
  test(
    'sin acceso no consulta backend; token ajeno no se asocia al usuario',
    () async {
      var requests = 0;
      final service = GestopagoService(
        client: MockClient((_) async {
          requests++;
          return jsonResponse(
            jsonEncode({'userId': 9, 'scope': 'catalog:read'}),
            200,
          );
        }),
      );
      await expectLater(
        service.obtenerCatalogo(2),
        throwsA(isA<GestopagoException>()),
      );
      expect(requests, 0);
      await expectLater(
        service.activarAcceso(2, access),
        throwsA(isA<GestopagoException>()),
      );
      expect(service.tieneAcceso(2), false);
      service.dispose();
    },
  );
  test('login verificado obtiene acceso automático y reutiliza sesión sin pedir códigos de Servicios', () async {
    final paths = <String>[];
    final service = GestopagoService(
      client: MockClient((request) async {
        paths.add(request.url.path);
        if (request.url.path.endsWith('/login-code')) {
          expect(request.method, 'POST');
          expect(jsonDecode(request.body), {
            'userId': 2,
            'email': 'usuario@example.com',
          });
          return jsonResponse(jsonEncode({'challengeId': challengeId}), 200);
        }
        if (request.url.path.endsWith('/verify-code')) {
          expect(jsonDecode(request.body), {
            'challengeId': challengeId,
            'code': '123456',
          });
          return jsonResponse(jsonEncode(loginResult()), 200);
        }
        expect(request.headers['Authorization'], 'Bearer $automaticAccess');
        if (request.url.path.endsWith('/logout')) {
          return jsonResponse('{}', 200);
        }
        return jsonResponse(jsonEncode(jsonCatalog()), 200);
      }),
    );
    expect(
      await service.solicitarCodigoInicioSesion(2, 'usuario@example.com'),
      challengeId,
    );
    expect(service.tieneAcceso(2), false);
    await service.verificarInicioSesion(
      userId: 2,
      email: 'usuario@example.com',
      challengeId: challengeId,
      code: '123456',
    );
    expect(GestopagoService.sesionVerificada(2, 'usuario@example.com'), true);
    expect(GestopagoService.sesionVerificada(2, 'otro@example.com'), false);
    await service.obtenerCatalogo(2);
    await service.obtenerCatalogo(2);
    expect(paths.where((path) => path.endsWith('/verify-code')).length, 1);
    expect(paths.where((path) => path.endsWith('/catalog')).length, 2);
    await service.revocarSesion(2);
    expect(paths.last, '/auth/logout');
    GestopagoService.cerrarSesion();
    expect(service.tieneAcceso(2), false);
    service.dispose();
  });
  test('rechaza sesión de otro correo y no restaura sesión al cancelar durante verificación', () async {
    final service = GestopagoService(
      client: MockClient(
        (_) async => jsonResponse(
          jsonEncode(loginResult(email: 'otro@example.com')),
          200,
        ),
      ),
    );
    await expectLater(
      service.verificarInicioSesion(
        userId: 2,
        email: 'usuario@example.com',
        challengeId: challengeId,
        code: '123456',
      ),
      throwsA(isA<GestopagoException>()),
    );
    expect(service.tieneAcceso(2), false);
    service.dispose();
    final response = Completer<http.Response>();
    final delayed = GestopagoService(
      client: MockClient((_) => response.future),
    );
    final pending = delayed.verificarInicioSesion(
      userId: 2,
      email: 'usuario@example.com',
      challengeId: challengeId,
      code: '123456',
    );
    final checked = expectLater(pending, throwsA(isA<GestopagoException>()));
    GestopagoService.cerrarSesion();
    response.complete(jsonResponse(jsonEncode(loginResult()), 200));
    await checked;
    expect(delayed.tieneAcceso(2), false);
    delayed.dispose();
  });
  test('servidor anterior y código inválido muestran errores útiles', () async {
    final old = GestopagoService(
      client: MockClient(
        (_) async => http.Response('<html>Not found</html>', 404),
      ),
    );
    await expectLater(
      old.solicitarCodigoInicioSesion(2, 'usuario@example.com'),
      throwsA(
        isA<GestopagoException>().having(
          (error) => error.code,
          'code',
          'BACKEND_OUTDATED',
        ),
      ),
    );
    old.dispose();
    final invalid = GestopagoService(
      client: MockClient(
        (_) async => jsonResponse('{"error":"LOGIN_INVALID_CODE"}', 401),
      ),
    );
    await expectLater(
      invalid.verificarInicioSesion(
        userId: 2,
        email: 'usuario@example.com',
        challengeId: challengeId,
        code: '000000',
      ),
      throwsA(
        isA<GestopagoException>().having(
          (error) => error.code,
          'code',
          'LOGIN_INVALID_CODE',
        ),
      ),
    );
    expect(invalid.tieneAcceso(2), false);
    invalid.dispose();
  });
  test(
    'evita sincronizaciones HTTP duplicadas y elimina acceso al cerrar sesión',
    () async {
      var calls = 0;
      final service = GestopagoService(
        client: MockClient((request) async {
          expect(
            request.headers.entries
                .singleWhere(
                  (entry) => entry.key.toLowerCase() == 'authorization',
                )
                .value,
            'Bearer $access',
          );
          if (request.url.path.endsWith('/session')) {
            return jsonResponse(
              jsonEncode({'userId': 2, 'scope': 'catalog:read'}),
              200,
            );
          }
          calls++;
          await Future<void>.delayed(const Duration(milliseconds: 20));
          return jsonResponse(jsonEncode(jsonCatalog()), 200);
        }),
      );
      await service.activarAcceso(2, access);
      await Future.wait([
        service.obtenerCatalogo(2),
        service.obtenerCatalogo(2),
      ]);
      expect(calls, 1);
      GestopagoService.cerrarSesion();
      expect(service.tieneAcceso(2), false);
      service.dispose();
    },
  );
  test(
    'cerrar sesión durante activación no restaura el acceso anterior',
    () async {
      final response = Completer<http.Response>();
      final service = GestopagoService(
        client: MockClient((_) => response.future),
      );
      final request = service.activarAcceso(2, access);
      final checked = expectLater(request, throwsA(isA<GestopagoException>()));
      GestopagoService.cerrarSesion();
      response.complete(
        jsonResponse(jsonEncode({'userId': 2, 'scope': 'catalog:read'}), 200),
      );
      await checked;
      expect(service.tieneAcceso(2), false);
      service.dispose();
    },
  );

  test('respuesta de sesión anterior no elimina un acceso nuevo', () async {
    final response = Completer<http.Response>();
    final service = GestopagoService(
      client: MockClient((request) async {
        if (request.url.path.endsWith('/session')) {
          return jsonResponse(
            jsonEncode({'userId': 2, 'scope': 'catalog:read'}),
            200,
          );
        }
        return response.future;
      }),
    );
    await service.activarAcceso(2, access);
    final request = service.obtenerCatalogo(2);
    final checked = expectLater(request, throwsA(isA<GestopagoException>()));
    GestopagoService.cerrarSesion();
    await service.activarAcceso(2, access);
    response.complete(jsonResponse(jsonEncode(jsonCatalog()), 200));
    await checked;
    expect(service.tieneAcceso(2), true);
    service.dispose();
  });

  testWidgets(
    'Servicios aparece después de Productos en menú y no hay desbordamiento',
    (tester) async {
      await tester.pumpWidget(const MaterialApp(home: UsuarioPage()));
      expect(
        tester.getTopLeft(find.text('Ver productos')).dy,
        lessThan(tester.getTopLeft(find.text('Servicios')).dy),
      );
      expect(
        tester.getTopLeft(find.text('Servicios')).dy,
        lessThan(tester.getTopLeft(find.text('Mi carrito')).dy),
      );
      expect(tester.takeException(), isNull);
    },
  );
  testWidgets(
    'Servicios carga automáticamente después del login y no muestra activación manual',
    (tester) async {
      var calls = 0;
      final service = GestopagoService(
        client: MockClient((request) async {
          if (request.url.path.endsWith('/verify-code')) {
            return jsonResponse(jsonEncode(loginResult()), 200);
          }
          if (request.url.path.contains('/logos/')) {
            return jsonResponse('{"error":"GESTOPAGO_LOGO_NOT_FOUND"}', 404);
          }
          expect(request.method, 'GET');
          expect(request.url.path, '/services/catalog');
          expect(
            request.url.host,
            Uri.parse(GestopagoService.defaultBaseUrl).host,
          );
          calls++;
          return jsonResponse(jsonEncode(jsonCatalog()), 200);
        }),
      );
      await service.verificarInicioSesion(
        userId: 2,
        email: 'usuario@example.com',
        challengeId: challengeId,
        code: '123456',
      );
      Future<void> openServices() async {
        await tester.runAsync(() async {
          await tester.pumpWidget(
            MaterialApp(
              home: ServiciosPage(
                categoriaInicial: 3,
                repository: repository,
                service: service,
                userId: 2,
              ),
            ),
          );
          await Future<void>.delayed(const Duration(milliseconds: 300));
        });
        await tester.pumpAndSettle();
      }

      await openServices();
      expect(find.text('Recarga'), findsOneWidget);
      expect(find.text('Activar acceso para actualizar'), findsNothing);
      expect(find.text('Acceso personal'), findsNothing);
      await tester.pumpWidget(const SizedBox.shrink());
      await openServices();
      expect(find.text('Recarga'), findsOneWidget);
      expect(service.tieneAcceso(2), true);
      expect(calls, 2);
      // Actualizar only downloads the stored catalog from our own backend.
      for (var i = 0; i < 2; i++) {
        await tester.tap(find.byTooltip('Actualizar catálogo'));
        await tester.runAsync(() async {
          await Future<void>.delayed(const Duration(milliseconds: 150));
        });
        await tester.pumpAndSettle();
      }
      expect(calls, 4);
      await tester.pumpWidget(const SizedBox.shrink());
      service.dispose();
    },
  );
  testWidgets(
    'muestra catálogo local offline y permite navegar al detalle sin transacciones',
    (tester) async {
      await tester.runAsync(() => repository.sincronizar(catalog([1])));
      final service = GestopagoService(
        client: MockClient((request) async {
          if (request.url.path.endsWith('/session')) {
            return jsonResponse(
              jsonEncode({'userId': 2, 'scope': 'catalog:read'}),
              200,
            );
          }
          throw http.ClientException('offline');
        }),
      );
      await tester.runAsync(() => service.activarAcceso(2, access));
      await tester.pumpWidget(
        MaterialApp(
          home: ServiciosPage(
            categoriaInicial: 3,
            repository: repository,
            service: service,
            userId: 2,
          ),
        ),
      );
      // Esperar el trabajo SQLite real fuera del reloj simulado de widgets.
      await tester.runAsync(() async {
        await Future<void>.delayed(const Duration(milliseconds: 150));
      });
      await tester.pumpAndSettle();
      expect(find.text('Recarga'), findsOneWidget);
      await tester.tap(find.byTooltip('Actualizar catálogo'));
      await tester.runAsync(() async {
        await Future<void>.delayed(const Duration(milliseconds: 100));
      });
      await tester.pumpAndSettle();
      expect(find.textContaining('Sin conexión'), findsOneWidget);
      expect(find.text('Recarga'), findsOneWidget);
      await tester.tap(find.text('Recarga'));
      await tester.pumpAndSettle();
      expect(find.text('Detalle del servicio'), findsOneWidget);
      expect(find.textContaining('pruebas Sandbox'), findsNothing);
      expect(find.text('Continuar'), findsOneWidget);
      expect(tester.takeException(), isNull);
      await tester.pumpWidget(const SizedBox.shrink());
      service.dispose();
    },
  );
}
