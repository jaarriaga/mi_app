import '../widgets/responsive_body.dart';

import 'package:flutter/material.dart';

import '../models/servicio_gestopago_model.dart';
import '../services/gestopago_logo_service.dart';
import '../widgets/servicio_logo.dart';
import '../sqlhelper.dart';
import 'compra_servicio_page.dart';

class DetalleServicioPage extends StatelessWidget {
  final ServicioGestopago servicio;
  final GestopagoLogoService? logos;
  final int? userId;
  const DetalleServicioPage({
    super.key,
    required this.servicio,
    this.logos,
    this.userId,
  });
  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(title: const Text('Detalle del servicio')),
    body: ResponsiveBody(
      maxWidth: 1200,
      child: ListView(
        padding: const EdgeInsets.all(20),
        children: [
          Center(
            child: ServicioLogo(
              idServicio: servicio.idServicio,
              nombre: servicio.servicio,
              logos: logos,
              userId: userId,
              size: 144,
            ),
          ),
          const SizedBox(height: 20),
          Text(
            servicio.servicio,
            style: Theme.of(context).textTheme.headlineSmall,
          ),
          const SizedBox(height: 12),
          Text(
            servicio.producto,
            style: Theme.of(context).textTheme.titleLarge,
          ),
          const SizedBox(height: 20),
          Card(
            child: ListTile(
              title: Text(servicio.etiquetaImporte),
              subtitle: Text(servicio.importeFormateado),
            ),
          ),
          if (servicio.tipoFront == 2)
            const Padding(
              padding: EdgeInsets.symmetric(vertical: 12),
              child: Text(
                'Este importe es la comisión reportada por el proveedor. El importe del recibo se determina por separado.',
              ),
            ),
          if (servicio.tipoFront != 1 && servicio.tipoFront != 2)
            const Padding(
              padding: EdgeInsets.symmetric(vertical: 12),
              child: Text(
                'El proveedor no especifica aquí el precio final del servicio.',
              ),
            ),
          const SizedBox(height: 12),
          Text('Categoría: ${servicio.categoria}'),
          const SizedBox(height: 12),
          Text('Referencia del servicio: ${servicio.descripcionReferencia}'),
          const SizedBox(height: 24),
          Text('Instrucciones', style: Theme.of(context).textTheme.titleLarge),
          const SizedBox(height: 12),
          SelectableText(
            servicio.legend.isEmpty
                ? 'El proveedor no incluyó instrucciones adicionales.'
                : servicio.legend,
          ),
          const SizedBox(height: 24),
          FilledButton.icon(
            icon: const Icon(Icons.payment),
            label: const Text('Continuar'),
            onPressed: () {
              final id = userId ?? SQLHelper.usuarioActualId;
              if (id == null) return;
              Navigator.push(
                context,
                MaterialPageRoute<void>(
                  builder: (_) =>
                      CompraServicioPage(servicio: servicio, userId: id),
                ),
              );
            },
          ),
        ],
      ),
    ),
  );
}
