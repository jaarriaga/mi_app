import 'package:flutter_test/flutter_test.dart';
import 'package:mi_app/services/browser_catalog_repository.dart';
import 'package:mi_app/models/servicio_gestopago_model.dart';

void main() {
  test('browser cache filters locally and preserves saved entries on partial or stale downloads without SQLite', () async {
    final repo = BrowserCatalogRepository();
    final date = DateTime.utc(2026, 10, 23);
    const a = ServicioGestopago(
      idProducto: 582,
      idServicio: 133,
      idCatTipoServicio: 2,
      tipoFront: 1,
      servicio: 'Telcel',
      producto: 'Recarga 10',
      precio: 10,
    );
    const b = ServicioGestopago(
      idProducto: 900,
      idServicio: 79,
      idCatTipoServicio: 5,
      tipoFront: 2,
      servicio: 'Servicio',
      producto: 'Recibo',
      precio: 5,
    );
    await repo.sincronizar(
      CatalogoGestopago(
        productos: [a, b],
        fetchedAt: date,
        syncAfter: date.add(const Duration(minutes: 15)),
        completo: true,
      ),
    );
    expect((await repo.consultar(categoria: 2)).single.idProducto, 582);
    expect((await repo.consultar(busqueda: 'recibo')).single.idProducto, 900);
    expect(await repo.categorias(), [2, 5]);
    await repo.sincronizar(
      CatalogoGestopago(
        productos: [a],
        fetchedAt: date,
        syncAfter: date,
        completo: false,
        desactualizado: true,
      ),
    );
    expect((await repo.consultar()).length, 2);
    expect(await repo.necesitaActualizar(DateTime.utc(2026, 12, 2)), true);
    expect((await repo.representantesCategorias()).length, 2);
    expect((await repo.proveedores(categoria: 2)).single['servicio'], 'Telcel');
    repo.clear();
    expect(await repo.consultar(), isEmpty);
  });
}
