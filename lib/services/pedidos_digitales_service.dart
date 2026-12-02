import 'dart:math';

import '../models/pedido_digital_model.dart';
import 'gestopago_service.dart';

class PedidosDigitalesService {
  final GestopagoService conexion;
  PedidosDigitalesService(this.conexion);
  static String nuevaSolicitud() {
    final random = Random.secure();
    final b = List<int>.generate(16, (_) => random.nextInt(256));
    b[6] = (b[6] & 15) | 64;
    b[8] = (b[8] & 63) | 128;
    final h = b.map((v) => v.toRadixString(16).padLeft(2, '0')).join();
    return '${h.substring(0, 8)}-${h.substring(8, 12)}-${h.substring(12, 16)}-${h.substring(16, 20)}-${h.substring(20)}';
  }

  Future<Map<String, dynamic>> opciones(int userId, int productId) =>
      conexion.solicitudDigital(userId, 'digital-orders/products/$productId');
  Future<PedidoDigital> crear(
    int userId,
    int productId,
    Map<String, dynamic> datos,
    String key,
  ) async => PedidoDigital.fromJson(
    await conexion.solicitudDigital(
      userId,
      'digital-orders',
      body: {'productId': productId, 'application': datos},
      idempotencyKey: key,
    ),
  );
  Future<PedidoDigital> consultar(
    int userId,
    String id, {
    bool revision = false,
  }) async => PedidoDigital.fromJson(
    await conexion.solicitudDigital(
      userId,
      'digital-orders/${revision ? 'review/' : ''}$id',
    ),
  );
  Future<({List<PedidoDigital> ordenes, String? siguiente})> historial(
    int userId, {
    String? cursor,
    String filtro = 'all',
    bool revision = false,
  }) async {
    final json = await conexion.solicitudDigital(
      userId,
      'digital-orders${revision ? '/review' : ''}?filter=$filtro${cursor == null ? '' : '&cursor=$cursor'}',
    );
    final orders = (json['orders'] as List)
        .map((v) => PedidoDigital.fromJson(Map<String, dynamic>.from(v as Map)))
        .toList();
    return (ordenes: orders, siguiente: json['nextCursor'] as String?);
  }

  Future<Map<String, dynamic>> abrirPaypal(int userId, String id) => conexion
      .solicitudDigital(userId, 'digital-orders/$id/paypal-order', body: {});
  Future<PedidoDigital> verificar(int userId, String id) async =>
      PedidoDigital.fromJson(
        await conexion.solicitudDigital(
          userId,
          'digital-orders/$id/confirm-payment',
          body: {},
        ),
      );
  Future<PedidoDigital> cancelar(int userId, String id) async =>
      PedidoDigital.fromJson(
        await conexion.solicitudDigital(
          userId,
          'digital-orders/$id/cancel',
          body: {},
        ),
      );
}
