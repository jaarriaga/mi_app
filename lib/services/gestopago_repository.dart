import 'package:sqflite/sqflite.dart';

import '../models/servicio_gestopago_model.dart';
import '../models/servicio_logo_model.dart';

import 'dart:typed_data';

class GestopagoRepository {
  final Database database;
  GestopagoRepository(this.database);
  static Future<void> crearTablas(DatabaseExecutor db) async {
    await crearTablaLogos(db);
    await db.execute('''CREATE TABLE IF NOT EXISTS servicios_gestopago (
      idProducto INTEGER PRIMARY KEY, idServicio INTEGER NOT NULL,
      servicio TEXT NOT NULL, producto TEXT NOT NULL, idCatTipoServicio INTEGER NOT NULL,
      tipoFront INTEGER, hasDigitoVerificador INTEGER, precio REAL NOT NULL CHECK(precio >= 0),
      showAyuda INTEGER, tipoReferencia TEXT NOT NULL DEFAULT '', legend TEXT NOT NULL DEFAULT '',
      actualizado_en TEXT NOT NULL, activo INTEGER NOT NULL DEFAULT 1 CHECK(activo IN (0,1))
    )''');
    await db.execute(
      'CREATE INDEX IF NOT EXISTS servicios_categoria ON servicios_gestopago(activo, idCatTipoServicio)',
    );
    await db.execute(
      'CREATE INDEX IF NOT EXISTS servicios_proveedor ON servicios_gestopago(activo, idServicio)',
    );
    await db.execute('''CREATE TABLE IF NOT EXISTS servicios_gestopago_sync (
      id INTEGER PRIMARY KEY CHECK(id = 1), fetched_at TEXT NOT NULL,
      sync_after TEXT NOT NULL, completo INTEGER NOT NULL, desactualizado INTEGER NOT NULL
    )''');
  }

  static Future<void> crearTablaLogos(DatabaseExecutor db) async {
    await db.execute('''CREATE TABLE IF NOT EXISTS servicios_gestopago_logos (
      idServicio INTEGER PRIMARY KEY, png BLOB NOT NULL, actualizado_en TEXT NOT NULL
    )''');
  }

  Future<ServicioLogoGuardado?> consultarLogo(int idServicio) async {
    final rows = await database.query(
      'servicios_gestopago_logos',
      where: 'idServicio = ?',
      whereArgs: [idServicio],
      limit: 1,
    );
    if (rows.isEmpty) return null;
    final data = rows.first['png'];
    final date = DateTime.tryParse(
      rows.first['actualizado_en']?.toString() ?? '',
    );
    if (data is! List<int> || date == null) return null;
    final bytes = data is Uint8List ? data : Uint8List.fromList(data);
    return esLogoServicioValido(bytes)
        ? ServicioLogoGuardado(bytes, date)
        : null;
  }

  Future<void> guardarLogo(int idServicio, Uint8List png, DateTime date) async {
    if (idServicio < 1 ||
        idServicio > 2147483647 ||
        !esLogoServicioValido(png)) {
      throw const FormatException('Logotipo inválido');
    }
    await database.transaction((txn) async {
      await txn.insert('servicios_gestopago_logos', {
        'idServicio': idServicio,
        'png': png,
        'actualizado_en': date.toUtc().toIso8601String(),
      }, conflictAlgorithm: ConflictAlgorithm.replace);
      final rows = await txn.rawQuery(
        'SELECT idServicio, length(png) AS bytes FROM servicios_gestopago_logos ORDER BY actualizado_en',
      );
      var total = rows.fold<int>(0, (sum, row) => sum + (row['bytes'] as int));
      for (final row in rows) {
        if (total <= 64 * 1024 * 1024) break;
        if (row['idServicio'] == idServicio) continue;
        await txn.delete(
          'servicios_gestopago_logos',
          where: 'idServicio = ?',
          whereArgs: [row['idServicio']],
        );
        total -= row['bytes'] as int;
      }
    });
  }

  Future<void> sincronizar(CatalogoGestopago catalogo) async {
    if (catalogo.productos.isEmpty) return;
    if (catalogo.productos.map((p) => p.idProducto).toSet().length !=
        catalogo.productos.length) {
      throw const FormatException('Catálogo duplicado');
    }
    await database.transaction((txn) async {
      final meta = await txn.query('servicios_gestopago_sync', where: 'id = 1');
      if (meta.isNotEmpty &&
          DateTime.parse(meta.first['fetched_at'] as String)
              .isAfter(catalogo.fetchedAt)) {
        return;
      }
      final full =
          catalogo.completo &&
          !catalogo.desactualizado &&
          catalogo.invalidos == 0;
      if (full) await txn.update('servicios_gestopago', {'activo': 0});
      final batch = txn.batch();
      for (final item in catalogo.productos) {
        batch.insert(
          'servicios_gestopago',
          item.toDb(catalogo.fetchedAt.toIso8601String()),
          conflictAlgorithm: ConflictAlgorithm.replace,
        );
      }
      batch.insert('servicios_gestopago_sync', {
        'id': 1,
        'fetched_at': catalogo.fetchedAt.toIso8601String(),
        'sync_after': catalogo.syncAfter.toIso8601String(),
        'completo': full ? 1 : 0,
        'desactualizado': catalogo.desactualizado ? 1 : 0,
      }, conflictAlgorithm: ConflictAlgorithm.replace);
      await batch.commit(noResult: true);
    });
  }

  Future<bool> necesitaActualizar([DateTime? now]) async {
    final rows = await database.query(
      'servicios_gestopago_sync',
      where: 'id = 1',
    );
    if (rows.isEmpty) return true;
    return !(now ?? DateTime.now().toUtc()).isBefore(
      DateTime.parse(rows.first['sync_after'] as String),
    );
  }

  Future<Map<String, Object?>?> estadoSync() async {
    final rows = await database.query(
      'servicios_gestopago_sync',
      where: 'id = 1',
    );
    return rows.isEmpty ? null : rows.first;
  }

  Future<List<ServicioGestopago>> consultar({
    int? categoria,
    int? proveedor,
    String busqueda = '',
    int limit = 50,
    int offset = 0,
  }) async {
    final where = ['activo = 1'];
    final args = <Object?>[];
    if (categoria != null) {
      where.add('idCatTipoServicio = ?');
      args.add(categoria);
    }
    if (proveedor != null) {
      where.add('idServicio = ?');
      args.add(proveedor);
    }
    if (busqueda.trim().isNotEmpty) {
      final value = busqueda
          .trim()
          .replaceAll('\\', '\\\\')
          .replaceAll('%', '\\%')
          .replaceAll('_', '\\_');
      where.add("(producto LIKE ? ESCAPE '\\' OR servicio LIKE ? ESCAPE '\\')");
      args.addAll(['%$value%', '%$value%']);
    }
    final rows = await database.query(
      'servicios_gestopago',
      where: where.join(' AND '),
      whereArgs: args,
      orderBy: 'servicio COLLATE NOCASE, producto COLLATE NOCASE, idProducto',
      limit: limit.clamp(1, 100),
      offset: offset < 0 ? 0 : offset,
    );
    return rows.map(ServicioGestopago.fromDb).toList();
  }

  Future<ServicioGestopago?> obtener(int id) async {
    final rows = await database.query(
      'servicios_gestopago',
      where: 'idProducto = ?',
      whereArgs: [id],
    );
    return rows.isEmpty ? null : ServicioGestopago.fromDb(rows.first);
  }

  Future<List<int>> categorias() async => (await database.rawQuery(
    'SELECT DISTINCT idCatTipoServicio FROM servicios_gestopago WHERE activo = 1 ORDER BY idCatTipoServicio',
  )).map((row) => row['idCatTipoServicio'] as int).toList();

  /// Un servicio activo por categoría proporciona el logotipo representativo.
  Future<List<ServicioGestopago>> representantesCategorias() async =>
      (await database.rawQuery('''SELECT s.* FROM servicios_gestopago s
        WHERE s.activo = 1 AND s.idProducto = (
          SELECT MIN(c.idProducto) FROM servicios_gestopago c
          WHERE c.activo = 1 AND c.idCatTipoServicio = s.idCatTipoServicio
        ) ORDER BY s.idCatTipoServicio'''))
          .map(ServicioGestopago.fromDb)
          .toList();
  Future<List<Map<String, Object?>>> proveedores({
    int? categoria,
  }) => database.rawQuery(
    'SELECT idServicio, MIN(servicio) AS servicio FROM servicios_gestopago WHERE activo = 1 '
    '${categoria == null ? '' : 'AND idCatTipoServicio = ? '}GROUP BY idServicio ORDER BY servicio COLLATE NOCASE',
    categoria == null ? [] : [categoria],
  );
}
