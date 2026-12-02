import 'package:flutter/material.dart';
import 'package:share_plus/share_plus.dart';

class ProductShareHelper {
  static Future<void> compartir(
    BuildContext context,
    Map<String, dynamic> producto,
  ) async {
    final nombre = producto['nombre']?.toString().trim() ?? 'Producto';
    final descripcion = producto['descripcion']?.toString().trim() ?? '';
    final precio = producto['precio'];
    final precioTexto = precio is num
        ? precio.toStringAsFixed(2)
        : precio.toString();
    final imagen = producto['imagen']?.toString().trim() ?? '';
    final imagenUrl = Uri.tryParse(imagen);

    final texto = [
      nombre,
      if (descripcion.isNotEmpty) descripcion,
      'Precio: \$$precioTexto MXN',
      if (imagenUrl != null &&
          (imagenUrl.scheme == 'https' || imagenUrl.scheme == 'http'))
        imagen,
    ].join('\n');

    final renderBox = context.findRenderObject() as RenderBox?;
    await SharePlus.instance.share(
      ShareParams(
        text: texto,
        subject: nombre,
        sharePositionOrigin: renderBox == null
            ? null
            : renderBox.localToGlobal(Offset.zero) & renderBox.size,
      ),
    );
  }
}
