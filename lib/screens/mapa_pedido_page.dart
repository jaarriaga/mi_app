import 'package:flutter/material.dart';
import 'package:flutter_map/flutter_map.dart';
import 'package:latlong2/latlong.dart';

class MapaPedidoPage extends StatelessWidget {
  final double latitud;
  final double longitud;
  final String? direccion;

  const MapaPedidoPage({
    super.key,
    required this.latitud,
    required this.longitud,
    this.direccion,
  });

  @override
  Widget build(BuildContext context) {
    final punto = LatLng(latitud, longitud);

    return Scaffold(
      appBar: AppBar(title: const Text('Ubicación del pedido')),
      body: Column(
        children: [
          Expanded(
            child: Stack(
              children: [
                FlutterMap(
                  options: MapOptions(initialCenter: punto, initialZoom: 17),
                  children: [
                    TileLayer(
                      urlTemplate:
                          'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
                      userAgentPackageName: 'com.example.mi_app',
                    ),
                    MarkerLayer(
                      markers: [
                        Marker(
                          point: punto,
                          width: 50,
                          height: 50,
                          child: const Icon(
                            Icons.location_pin,
                            size: 50,
                            color: Colors.red,
                          ),
                        ),
                      ],
                    ),
                  ],
                ),
                const Positioned(
                  right: 6,
                  bottom: 6,
                  child: ColoredBox(
                    color: Colors.white,
                    child: Padding(
                      padding: EdgeInsets.symmetric(horizontal: 4, vertical: 2),
                      child: Text(
                        '© OpenStreetMap contributors',
                        style: TextStyle(fontSize: 11),
                      ),
                    ),
                  ),
                ),
              ],
            ),
          ),
          Padding(
            padding: const EdgeInsets.all(16),
            child: Text(
              direccion == null || direccion!.trim().isEmpty
                  ? 'Ubicación registrada para este pedido'
                  : direccion!,
              textAlign: TextAlign.center,
            ),
          ),
        ],
      ),
    );
  }
}
