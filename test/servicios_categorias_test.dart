import 'dart:io';
import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:sqflite_common_ffi/sqflite_ffi.dart';
import 'package:mi_app/models/servicio_gestopago_model.dart';
import 'package:mi_app/screens/servicios_page.dart';
import 'package:mi_app/services/gestopago_repository.dart';
import 'package:mi_app/services/gestopago_service.dart';
import 'package:mi_app/widgets/servicio_logo.dart';

ServicioGestopago product(int id, int category, int provider) =>
    ServicioGestopago(
      idProducto: id,
      idServicio: provider,
      idCatTipoServicio: category,
      servicio: 'Proveedor $provider',
      producto: 'Producto $id',
      precio: 50,
      tipoFront: 1,
    );
void main() {
  sqfliteFfiInit();
  databaseFactory = databaseFactoryFfi;
  late Database database;
  late GestopagoRepository repository;
  late GestopagoService service;
  setUp(() async {
    GestopagoService.cerrarSesion();
    database = await databaseFactoryFfi.openDatabase(inMemoryDatabasePath);
    await GestopagoRepository.crearTablas(database);
    repository = GestopagoRepository(database);
    service = GestopagoService(
      client: MockClient((_) async => throw http.ClientException('offline')),
    );
    final today = DateTime.now().toUtc();
    await repository.sincronizar(
      CatalogoGestopago(
        productos: [
          product(1, 1, 79),
          product(2, 1, 79),
          product(3, 2, 80),
          product(4, 3, 81),
          product(5, 18, 82),
        ],
        fetchedAt: today,
        syncAfter: today.add(const Duration(days: 1)),
        completo: true,
        desactualizado: false,
      ),
    );
    final png = File('backend/test/fixtures/service-logo.png')
        .readAsBytesSync();
    for (final id in [79, 80, 81, 82]) {
      await repository.guardarLogo(id, png, today);
    }
  });
  tearDown(() async {
    GestopagoService.cerrarSesion();
    service.dispose();
    await database.close();
  });

  Future<void> mount(
    WidgetTester tester, {
    double width = 360,
    double scale = 1,
    GlobalKey? preview,
  }) async {
    tester.view.physicalSize = Size(width, 800);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    await tester.runAsync(() async {
      await tester.pumpWidget(
        MaterialApp(
          builder: (context, child) => MediaQuery(
            data: MediaQuery.of(context)
                .copyWith(textScaler: TextScaler.linear(scale)),
            child: child!,
          ),
          home: RepaintBoundary(
            key: preview,
            child: ServiciosPage(
              repository: repository,
              service: service,
              userId: 2,
            ),
          ),
        ),
      );
      await Future<void>.delayed(const Duration(milliseconds: 250));
      await tester.pump();
      await Future<void>.delayed(const Duration(milliseconds: 100));
    });
    await tester.pumpAndSettle();
  }

  test('una categoría por mosaico, representante activo y selección sin mezclar productos', () async {
    final representatives = await repository.representantesCategorias();
    expect(representatives.map((item) => item.idCatTipoServicio), [
      1,
      2,
      3,
      18,
    ]);
    expect(representatives.first.idServicio, 79);
    await database.update(
      'servicios_gestopago',
      {'activo': 0},
      where: 'idProducto = ?',
      whereArgs: [1],
    );
    expect((await repository.representantesCategorias()).first.idProducto, 2);
    expect(
      (await repository.consultar(categoria: 1)).map((item) => item.idProducto),
      [2],
    );
  });
  testWidgets(
    'mosaicos de tres columnas con imagen y navegación a productos de la categoría',
    (tester) async {
      await mount(tester);
      final grid = tester.widget<GridView>(find.byType(GridView));
      expect(
        (grid.gridDelegate as SliverGridDelegateWithFixedCrossAxisCount)
            .crossAxisCount,
        3,
      );
      expect(find.byType(ServicioLogo), findsNWidgets(4));
      expect(find.byType(Image), findsNWidgets(4));
      expect(find.byType(DropdownButtonFormField<int>), findsNothing);
      expect(
        tester.getTopLeft(find.byKey(const ValueKey('categoria:1'))).dy,
        tester.getTopLeft(find.byKey(const ValueKey('categoria:3'))).dy,
      );
      expect(
        tester.getTopLeft(find.byKey(const ValueKey('categoria:18'))).dy,
        greaterThan(
          tester.getTopLeft(find.byKey(const ValueKey('categoria:1'))).dy,
        ),
      );
      await tester.runAsync(() async {
        await tester.tap(find.text('Movistar'));
        await tester.pump();
        await Future<void>.delayed(const Duration(milliseconds: 200));
      });
      await tester.pumpAndSettle();
      expect(find.text('Producto 1'), findsOneWidget);
      expect(find.text('Producto 2'), findsOneWidget);
      expect(find.text('Producto 3'), findsNothing);
      expect(find.text('Buscar producto o proveedor'), findsOneWidget);
      await tester.tap(find.text('Producto 1'));
      await tester.pumpAndSettle();
      expect(find.text('Detalle del servicio'), findsOneWidget);
      expect(tester.takeException(), isNull);
      await tester.pumpWidget(const SizedBox.shrink());
    },
  );
  testWidgets('busca categorías y conserva mosaicos e imágenes sin conexión', (
    tester,
  ) async {
    await mount(tester);
    await tester.enterText(find.byType(TextField), 'tel');
    await tester.pumpAndSettle();
    expect(find.text('Telcel'), findsOneWidget);
    expect(find.text('Movistar'), findsNothing);
    await tester.enterText(find.byType(TextField), 'sin resultados');
    await tester.pumpAndSettle();
    expect(
      find.text('No hay categorías que coincidan con la búsqueda.'),
      findsOneWidget,
    );
    await tester.enterText(find.byType(TextField), '');
    await tester.pumpAndSettle();
    await tester.tap(find.byTooltip('Actualizar catálogo'));
    await tester.pumpAndSettle();
    expect(find.byType(ServicioLogo), findsNWidgets(4));
    expect(find.byType(Image), findsNWidgets(4));
    expect(find.textContaining('Inicia sesión nuevamente'), findsOneWidget);
    expect(tester.takeException(), isNull);
    await tester.pumpWidget(const SizedBox.shrink());
  });
  testWidgets('tres columnas a 320 px con texto ampliado no desbordan', (
    tester,
  ) async {
    await mount(tester, width: 320, scale: 2);
    expect(find.byType(GridView), findsOneWidget);
    expect(tester.takeException(), isNull);
    await tester.pumpWidget(const SizedBox.shrink());
  });
  testWidgets('vista de categorías se renderiza en tema oscuro', (
    tester,
  ) async {
    final preview = GlobalKey();
    tester.view.physicalSize = const Size(360, 800);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);
    await tester.runAsync(() async {
      for (final entry in {
        'SERVICES_PREVIEW_FONT': 'CategoriasPreview',
        'SERVICES_PREVIEW_ICONS': 'MaterialIcons',
      }.entries) {
        final path = Platform.environment[entry.key];
        if (path == null) continue;
        await (FontLoader(entry.value)..addFont(
              Future.value(File(path).readAsBytesSync().buffer.asByteData()),
            ))
            .load();
      }
      await tester.pumpWidget(
        MaterialApp(
          theme: ThemeData.dark(useMaterial3: true).copyWith(
            textTheme: ThemeData.dark().textTheme.apply(
              fontFamily:
                  Platform.environment.containsKey('SERVICES_PREVIEW_FONT')
                  ? 'CategoriasPreview'
                  : null,
            ),
          ),
          home: RepaintBoundary(
            key: preview,
            child: ServiciosPage(
              repository: repository,
              service: service,
              userId: 2,
            ),
          ),
        ),
      );
      await Future<void>.delayed(const Duration(milliseconds: 250));
      await tester.pump();
      await Future<void>.delayed(const Duration(milliseconds: 100));
    });
    await tester.pumpAndSettle();
    if (Platform.environment['SERVICES_CATEGORY_PREVIEW'] == '1') {
      await tester.runAsync(() async {
        for (final element in find.byType(Image).evaluate()) {
          await precacheImage((element.widget as Image).image, element);
        }
      });
      await tester.pumpAndSettle();
      final boundary =
          preview.currentContext!.findRenderObject()! as RenderRepaintBoundary;
      await tester.runAsync(() async {
        final image = await boundary.toImage(pixelRatio: 1);
        final bytes = await image.toByteData(format: ui.ImageByteFormat.png);
        await File('.dart_tool/categorias-preview.png')
            .writeAsBytes(bytes!.buffer.asUint8List());
        image.dispose();
      });
    }
    expect(tester.takeException(), isNull);
    await tester.pumpWidget(const SizedBox.shrink());
  });
}
