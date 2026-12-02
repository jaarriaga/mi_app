import 'dart:typed_data';

import 'package:sqflite/sqflite.dart';

import '../models/servicio_gestopago_model.dart';
import '../models/servicio_logo_model.dart';
import 'gestopago_repository.dart';

// Disposable browser cache only. Catalog authority and all purchases remain on Node.
class BrowserCatalogRepository implements GestopagoRepository {
  CatalogoGestopago? _catalog;
  final Map<int, ServicioLogoGuardado> _logos = {};
  @override
  Database get database => throw UnsupportedError('La Web no utiliza SQFlite');
  @override
  Future<void> sincronizar(CatalogoGestopago catalogo) async {
    if (_catalog != null && _catalog!.fetchedAt.isAfter(catalogo.fetchedAt)) {
      return;
    }
    final full =
        catalogo.completo &&
        !catalogo.desactualizado &&
        catalogo.invalidos == 0;
    final products = <int, ServicioGestopago>{
      if (!full)
        for (final p in _catalog?.productos ?? <ServicioGestopago>[])
          p.idProducto: p,
      for (final p in catalogo.productos) p.idProducto: p,
    };
    _catalog = CatalogoGestopago(
      productos: products.values.toList(),
      fetchedAt: catalogo.fetchedAt,
      syncAfter: catalogo.syncAfter,
      completo: catalogo.completo,
      desactualizado: catalogo.desactualizado,
      invalidos: catalogo.invalidos,
    );
  }

  @override
  Future<bool> necesitaActualizar([DateTime? now]) async =>
      _catalog == null ||
      !(now ?? DateTime.now()).isBefore(_catalog!.syncAfter);
  @override
  Future<Map<String, Object?>?> estadoSync() async => _catalog == null
      ? null
      : {
          'completo': _catalog!.completo ? 1 : 0,
          'desactualizado': _catalog!.desactualizado ? 1 : 0,
        };
  @override
  Future<List<ServicioGestopago>> consultar({
    int? categoria,
    int? proveedor,
    String busqueda = '',
    int limit = 50,
    int offset = 0,
  }) async {
    final query = busqueda.trim().toLowerCase();
    final rows =
        (_catalog?.productos ?? <ServicioGestopago>[])
            .where(
              (p) =>
                  (categoria == null || p.idCatTipoServicio == categoria) &&
                  (proveedor == null || p.idServicio == proveedor) &&
                  (query.isEmpty ||
                      p.producto.toLowerCase().contains(query) ||
                      p.servicio.toLowerCase().contains(query)),
            )
            .toList()
          ..sort((a, b) {
            final service = a.servicio.toLowerCase().compareTo(
              b.servicio.toLowerCase(),
            );
            return service != 0
                ? service
                : a.producto.toLowerCase().compareTo(b.producto.toLowerCase());
          });
    return rows
        .skip(offset < 0 ? 0 : offset)
        .take(limit.clamp(1, 100))
        .toList();
  }

  @override
  Future<ServicioGestopago?> obtener(int id) async {
    for (final p in _catalog?.productos ?? <ServicioGestopago>[]) {
      if (p.idProducto == id) return p;
    }
    return null;
  }

  @override
  Future<List<int>> categorias() async =>
      (_catalog?.productos.map((p) => p.idCatTipoServicio).toSet().toList() ??
            <int>[])
        ..sort();
  @override
  Future<List<ServicioGestopago>> representantesCategorias() async {
    final byCategory = <int, ServicioGestopago>{};
    for (final p in _catalog?.productos ?? <ServicioGestopago>[]) {
      final old = byCategory[p.idCatTipoServicio];
      if (old == null || p.idProducto < old.idProducto) {
        byCategory[p.idCatTipoServicio] = p;
      }
    }
    return byCategory.values.toList()
      ..sort((a, b) => a.idCatTipoServicio.compareTo(b.idCatTipoServicio));
  }

  @override
  Future<List<Map<String, Object?>>> proveedores({int? categoria}) async {
    final values = <int, String>{};
    for (final p in _catalog?.productos ?? <ServicioGestopago>[]) {
      if (categoria == null || p.idCatTipoServicio == categoria) {
        values[p.idServicio] = p.servicio;
      }
    }
    return values.entries
        .map((e) => <String, Object?>{'idServicio': e.key, 'servicio': e.value})
        .toList()
      ..sort(
        (a, b) => (a['servicio'] as String).compareTo(b['servicio'] as String),
      );
  }

  @override
  Future<ServicioLogoGuardado?> consultarLogo(int idServicio) async =>
      _logos[idServicio];
  @override
  Future<void> guardarLogo(int idServicio, Uint8List png, DateTime date) async {
    if (!esLogoServicioValido(png)) {
      throw const FormatException('Logotipo inválido');
    }
    if (_logos.length >= 100) _logos.remove(_logos.keys.first);
    _logos[idServicio] = ServicioLogoGuardado(png, date);
  }

  void clear() {
    _catalog = null;
    _logos.clear();
  }
}
