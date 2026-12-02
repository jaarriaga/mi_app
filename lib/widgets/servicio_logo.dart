import 'dart:typed_data';

import 'package:flutter/material.dart';

import '../services/gestopago_logo_service.dart';

class ServicioLogo extends StatefulWidget {
  final int idServicio;
  final String nombre;
  final GestopagoLogoService? logos;
  final int? userId;
  final double size;
  const ServicioLogo({
    super.key,
    required this.idServicio,
    required this.nombre,
    required this.logos,
    required this.userId,
    this.size = 56,
  });
  @override
  State<ServicioLogo> createState() => _ServicioLogoState();
}

class _ServicioLogoState extends State<ServicioLogo> {
  late Future<Uint8List?> _image;
  @override
  void initState() {
    super.initState();
    _load();
  }

  void _load() {
    _image =
        widget.logos?.obtener(widget.idServicio, widget.userId) ??
        Future.value(null);
  }

  @override
  void didUpdateWidget(covariant ServicioLogo oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.idServicio != widget.idServicio ||
        oldWidget.logos != widget.logos ||
        oldWidget.userId != widget.userId) {
      _load();
    }
  }

  Widget _placeholder() => Icon(
    Icons.miscellaneous_services,
    size: widget.size * .5,
    color: Colors.blueGrey.shade700,
  );
  @override
  Widget build(BuildContext context) => Semantics(
    label: 'Logotipo de ${widget.nombre}',
    image: true,
    child: Container(
      width: widget.size,
      height: widget.size,
      padding: const EdgeInsets.all(6),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(12),
      ),
      child: ClipRRect(
        borderRadius: BorderRadius.circular(6),
        child: FutureBuilder<Uint8List?>(
          future: _image,
          builder: (context, snapshot) {
            final bytes = snapshot.data;
            return bytes == null
                ? _placeholder()
                : Image.memory(
                    bytes,
                    fit: BoxFit.contain,
                    excludeFromSemantics: true,
                    cacheWidth:
                        (widget.size * MediaQuery.devicePixelRatioOf(context))
                            .round(),
                    errorBuilder: (_, error, stack) => _placeholder(),
                  );
          },
        ),
      ),
    ),
  );
}
