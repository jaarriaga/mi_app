import '../widgets/responsive_body.dart';

import 'package:flutter/material.dart';
import 'package:flutter/foundation.dart';
import 'package:geocoding/geocoding.dart';
import 'package:geolocator/geolocator.dart';
import 'package:local_auth/local_auth.dart';

import '../mail_helper.dart';
import '../sqlhelper.dart';
import '../services/paypal_service.dart';
import '../services/app_backend.dart';
import '../widgets/server_purchase_confirmation.dart';

import 'package:url_launcher/url_launcher.dart';

class PagarFinalizarPage extends StatefulWidget {
  const PagarFinalizarPage({super.key});

  @override
  State<PagarFinalizarPage> createState() => _PagarFinalizarPageState();
}

class _PagarFinalizarPageState extends State<PagarFinalizarPage> {
  final LocalAuthentication _autenticacion = LocalAuthentication();
  // =========================================================
  // DATOS
  // =========================================================

  List<Map<String, dynamic>> carrito = [];
  double? latitud;
  double? longitud;
  Map<String, dynamic> direccion = {};
  String? errorUbicacion;
  bool cargando = true;
  bool obteniendoUbicacion = false;
  bool procesando = false;

  static const String metodoPago = 'PayPal';
  bool capturaConfirmada = false;
  Map<String, dynamic>? checkoutPendiente;

  @override
  void initState() {
    super.initState();
    cargarDatos();
    obtenerUbicacion();
  }

  Future<void> cargarDatos() async {
    try {
      final datosCarrito = await SQLHelper.obtenerCarrito();
      final userId = SQLHelper.usuarioActualId;
      var pendiente = userId == null
          ? null
          : await PaypalService.pending(userId);
      if (pendiente?['orderId'] is String &&
          await SQLHelper.pedidoPorOrdenPaypal(
                pendiente!['orderId'] as String,
              ) !=
              null) {
        await PaypalService.clear(userId!);
        pendiente = null;
      }
      if (!mounted) return;
      setState(() {
        carrito = datosCarrito;
        checkoutPendiente = pendiente;
        cargando = false;
      });
    } catch (_) {
      if (!mounted) return;
      setState(() => cargando = false);
      mostrarMensaje('No se pudieron cargar los datos de la compra');
    }
  }

  Future<void> obtenerUbicacion() async {
    if (obteniendoUbicacion) return;
    setState(() {
      obteniendoUbicacion = true;
      errorUbicacion = null;
      latitud = null;
      longitud = null;
      direccion = {};
    });

    try {
      if (!await Geolocator.isLocationServiceEnabled()) {
        throw Exception(
          'Activa la ubicación del dispositivo para realizar la compra.',
        );
      }
      var permiso = await Geolocator.checkPermission();
      if (permiso == LocationPermission.denied) {
        permiso = await Geolocator.requestPermission();
      }
      if (permiso == LocationPermission.deniedForever) {
        throw Exception(
          'Se necesita permiso de ubicación. Actívalo en la configuración de la aplicación.',
        );
      }
      if (permiso == LocationPermission.denied) {
        throw Exception(
          'Se necesita permiso de ubicación para registrar el punto de entrega.',
        );
      }

      final posicion = await Geolocator.getCurrentPosition(
        locationSettings: const LocationSettings(
          accuracy: LocationAccuracy.high,
          timeLimit: Duration(seconds: 20),
        ),
      );
      final lat = posicion.latitude;
      final lon = posicion.longitude;
      if (!lat.isFinite ||
          !lon.isFinite ||
          lat < -90 ||
          lat > 90 ||
          lon < -180 ||
          lon > 180) {
        throw Exception(
          'No fue posible obtener tu ubicación. Intenta nuevamente.',
        );
      }

      Map<String, dynamic> datosDireccion = {};
      try {
        final lugares = kIsWeb
            ? <Placemark>[]
            : await Geocoding()
                  .placemarkFromCoordinates(lat, lon)
                  .timeout(const Duration(seconds: 8));
        if (lugares.isNotEmpty) {
          final lugar = lugares.first;
          datosDireccion = {
            'calle': lugar.thoroughfare,
            'numero_exterior': lugar.subThoroughfare,
            'colonia': lugar.subLocality,
            'codigo_postal': lugar.postalCode,
            'ciudad': lugar.locality,
            'estado': lugar.administrativeArea,
            'pais': lugar.country,
          };
        }
      } catch (_) {
        // La dirección descriptiva es opcional; las coordenadas bastan.
      }

      if (!mounted) return;
      setState(() {
        latitud = lat;
        longitud = lon;
        direccion = datosDireccion;
        obteniendoUbicacion = false;
      });
    } catch (e) {
      if (!mounted) return;
      final mensaje = e is Exception && e.toString().startsWith('Exception: ')
          ? e.toString().replaceFirst('Exception: ', '')
          : 'No fue posible obtener tu ubicación. Intenta nuevamente.';
      setState(() {
        errorUbicacion = mensaje;
        obteniendoUbicacion = false;
      });
      mostrarMensaje(mensaje);
    }
  }
  // =========================================================
  // CALCULAR TOTAL
  // =========================================================

  double calcularTotal() {
    return SQLHelper.totalCarritoCentavos(carrito) / 100;
  }

  // =========================================================
  // AUTORIZACIÓN EN EL NAVEGADOR Y CAPTURA POR EL BACKEND
  // =========================================================

  Future<PaypalPayment?> autorizarPaypal(Map<String, dynamic> checkout) async {
    if (!mounted) return null;
    bool verificando = false;
    String? mensaje;
    return showDialog<PaypalPayment>(
      context: context,
      barrierDismissible: false,
      builder: (dialogContext) {
        return StatefulBuilder(
          builder: (context, cambiar) => PopScope(
            canPop: false,
            child: AlertDialog(
              title: const Text('PayPal Sandbox'),
              content: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  const Text(
                    'Autoriza el pago en el navegador. Después regresa aquí para verificar y finalizar.',
                  ),
                  if (mensaje != null) Text(mensaje!),
                  if (verificando) const CircularProgressIndicator(),
                ],
              ),
              actions: [
                TextButton(
                  onPressed: verificando
                      ? null
                      : () async {
                          try {
                            if (!await launchUrl(
                              Uri.parse(checkout['approvalUrl'] as String),
                              mode: LaunchMode.externalApplication,
                            )) {
                              throw const PaypalException('BROWSER_ERROR');
                            }
                          } catch (_) {
                            if (context.mounted) {
                              cambiar(
                                () => mensaje = 'No se pudo abrir el navegador. Intenta nuevamente.',
                              );
                            }
                          }
                        },
                  child: const Text('Abrir PayPal'),
                ),
                TextButton(
                  onPressed: verificando
                      ? null
                      : () async {
                          cambiar(() => verificando = true);
                          try {
                            await PaypalService.cancelarOrden(
                              SQLHelper.usuarioActualId!,
                              checkout,
                            );
                            if (dialogContext.mounted) {
                              Navigator.pop(dialogContext);
                            }
                          } catch (_) {
                            if (context.mounted) {
                              cambiar(() {
                                verificando = false;
                                mensaje = 'No se pudo cancelar. Verifica el pago antes de volver a intentar.';
                              });
                            }
                          }
                        },
                  child: const Text('Cancelar pago'),
                ),
                ElevatedButton(
                  onPressed: verificando
                      ? null
                      : () async {
                          cambiar(() => verificando = true);
                          try {
                            final actual =
                                await SQLHelper.validarCarritoParaPago();
                            if (SQLHelper.firmaCarrito(actual) !=
                                checkout['signature']) {
                              throw const PaypalException('CART_CHANGED');
                            }
                            final pago = await PaypalService.capturarOrden(
                              checkout,
                            );
                            if (dialogContext.mounted) {
                              Navigator.pop(dialogContext, pago);
                            }
                          } catch (error) {
                            if (context.mounted) {
                              cambiar(() {
                                verificando = false;
                                mensaje =
                                    error is PaypalException &&
                                        error.code == 'ORDER_NOT_APPROVED'
                                    ? 'El pago todavía no está autorizado. Completa el proceso en PayPal.'
                                    : 'No fue posible verificar el pago. Reintenta la verificación; se usará la misma orden.';
                              });
                            }
                          }
                        },
                  child: const Text('Verificar y finalizar'),
                ),
                TextButton(
                  onPressed: verificando
                      ? null
                      : () => Navigator.pop(dialogContext),
                  child: const Text('Continuar después'),
                ),
              ],
            ),
          ),
        );
      },
    );
  }

  Future<bool> autenticarCompra() async {
    if (SQLHelper.usaBackend) {
      // Web has no local_auth plugin. Re-authenticate the password on Node and
      // verify another email OTP; never silently bypass purchase confirmation.
      return confirmServerPurchase(context);
    }
    try {
      if (!await _autenticacion.isDeviceSupported()) {
        mostrarMensaje(
          'Configura huella o PIN en el dispositivo para confirmar la compra.',
        );
        return false;
      }
      if (!mounted) return false;
      final autenticado = await _autenticacion.authenticate(
        localizedReason: 'Confirma tu identidad para realizar esta compra',
        biometricOnly: false,
        persistAcrossBackgrounding: true,
      );
      if (!mounted) return false;
      if (!autenticado) {
        mostrarMensaje('Compra cancelada: no se confirmó tu identidad.');
      }
      return autenticado;
    } on LocalAuthException catch (e) {
      if (e.code == LocalAuthExceptionCode.noCredentialsSet) {
        mostrarMensaje(
          'Configura huella o PIN en el dispositivo para confirmar la compra.',
        );
      } else if (e.code == LocalAuthExceptionCode.userCanceled ||
          e.code == LocalAuthExceptionCode.systemCanceled) {
        mostrarMensaje('Compra cancelada: no se confirmó tu identidad.');
      } else {
        mostrarMensaje('No se pudo confirmar tu identidad. Intenta de nuevo.');
      }
      return false;
    } catch (_) {
      mostrarMensaje('No se pudo confirmar tu identidad. Intenta de nuevo.');
      return false;
    }
  }

  Future<void> cancelarCheckoutPendiente() async {
    final userId = SQLHelper.usuarioActualId;
    final checkout = checkoutPendiente;
    if (procesando || userId == null || checkout == null) return;
    setState(() => procesando = true);
    try {
      await PaypalService.cancelarOrden(userId, checkout);
      if (!mounted) return;
      setState(() => checkoutPendiente = null);
      mostrarMensaje('El pago fue cancelado.');
    } catch (_) {
      mostrarMensaje(
        'No se pudo cancelar la operación. Si el pago se capturó, conserva la misma orden y contacta al administrador.',
      );
    } finally {
      if (mounted) setState(() => procesando = false);
    }
  }

  // =========================================================
  // PAGAR Y FINALIZAR
  // =========================================================

  Future<void> pagarYFinalizar() async {
    if (procesando) return;
    final lat = latitud;
    final lon = longitud;
    if (obteniendoUbicacion ||
        lat == null ||
        lon == null ||
        !lat.isFinite ||
        !lon.isFinite ||
        lat < -90 ||
        lat > 90 ||
        lon < -180 ||
        lon > 180) {
      mostrarMensaje(
        'No fue posible obtener tu ubicación. Intenta nuevamente.',
      );
      return;
    }
    if (carrito.isEmpty) {
      mostrarMensaje('Tu carrito está vacío');

      return;
    }

    // =======================================================
    // COPIAR DATOS ANTES DE CREAR PEDIDO
    // =======================================================
    //
    // crearPedidoDesdeCarrito()
    // vacía el carrito de SQLite.
    //
    // Pero esta lista local todavía contiene
    // los productos y la utilizaremos para
    // generar el correo.
    //
    // =======================================================

    List<Map<String, dynamic>> productosCompra =
        List<Map<String, dynamic>>.from(carrito);

    var total = calcularTotal();

    setState(() {
      procesando = true;
    });

    try {
      if (!await autenticarCompra() || !mounted) return;

      // =====================================================
      // 1. PROCESAR PAGO
      // =====================================================

      final userId = SQLHelper.usuarioActualId;
      if (userId == null) throw Exception('No hay una sesión iniciada');
      capturaConfirmada = false;
      productosCompra = await SQLHelper.validarCarritoParaPago();
      carrito = productosCompra;
      total = calcularTotal();
      final firma = SQLHelper.firmaCarrito(productosCompra);
      final checkout = await PaypalService.crearOrden(
        userId,
        SQLHelper.montoPaypal(SQLHelper.totalCarritoCentavos(productosCompra)),
        firma,
      );
      final pagoPaypal = await autorizarPaypal(checkout);
      if (pagoPaypal == null) {
        final pendiente = await PaypalService.pending(userId);
        mostrarMensaje(
          pendiente == null
              ? 'El pago fue cancelado.'
              : 'Puedes continuar el pago con la misma orden más tarde.',
        );
        return;
      }
      capturaConfirmada = true;

      // =====================================================
      // 2. CREAR PEDIDO
      // =====================================================
      //
      // Aquí:
      //
      // - se crea pedido
      // - se guarda la ubicación del pedido
      // - se crean detalles
      // - se descuenta stock
      // - se vacía carrito
      //
      // =====================================================

      final pedidoId = await SQLHelper.crearPedidoDesdeCarrito(
        latitud: lat,
        longitud: lon,
        calle: direccion['calle']?.toString(),
        numeroExterior: direccion['numero_exterior']?.toString(),
        colonia: direccion['colonia']?.toString(),
        codigoPostal: direccion['codigo_postal']?.toString(),
        ciudad: direccion['ciudad']?.toString(),
        estado: direccion['estado']?.toString(),
        pagoPaypal: pagoPaypal,
        firmaCarritoEsperada: firma,
      );
      try {
        await PaypalService.clear(userId);
      } catch (_) {
        /* El pedido ya existe. */
      }

      // =====================================================
      // DESDE AQUÍ LA COMPRA YA EXISTE
      // =====================================================

      bool correoEnviado = false;

      // =====================================================
      // 3. BUSCAR USUARIO
      // =====================================================

      try {
        final usuarioId = SQLHelper.usuarioActualId;

        if (usuarioId != null) {
          final usuario = await SQLHelper.obtenerUsuarioPorId(usuarioId);

          if (usuario != null) {
            final correo = usuario['correo']?.toString().trim() ?? '';

            final nombre = usuario['nombre']?.toString().trim() ?? 'Usuario';

            // ===============================================
            // 4. ENVIAR CORREO
            // ===============================================

            if (correo.isNotEmpty) {
              if (SQLHelper.usaBackend) {
                await AppBackend.action('enviarCorreoPedido', {
                  'pedidoId': pedidoId,
                });
              } else {
                await MailHelper.enviarConfirmacionCompra(
                  destino: correo,

                  nombreUsuario: nombre,

                  pedidoId: pedidoId,

                  productos: productosCompra,

                  total: total,

                  direccion: direccion,

                  metodoPago: metodoPago,

                  estado: 'Pendiente',
                  paypalOrderId: pagoPaypal.orderId,
                  paypalCaptureId: pagoPaypal.captureId,
                );
              }

              correoEnviado = true;
            }
          }
        }
      } catch (e) {
        // ===================================================
        // IMPORTANTE
        // ===================================================
        //
        // Si Gmail falla NO cancelamos
        // el pedido.
        //
        // ===================================================

        correoEnviado = false;

        debugPrint(
          'Pedido creado correctamente, '
          'pero no se pudo enviar '
          'el correo: $e',
        );
      }

      if (!mounted) return;

      // =====================================================
      // 5. MOSTRAR RESULTADO
      // =====================================================

      await showDialog(
        context: context,

        barrierDismissible: false,

        builder: (dialogContext) {
          return AlertDialog(
            title: const Text('Compra realizada'),

            content: Text(
              correoEnviado
                  ? 'Tu pedido #$pedidoId '
                        'se registró correctamente.\n\n'
                        'Estado inicial: Pendiente.\n'
                        'El administrador podrá '
                        'marcarlo como atendido.\n\n'
                        'También enviamos la '
                        'confirmación de compra '
                        'a tu correo.'
                  : 'Tu pedido #$pedidoId '
                        'se registró correctamente.\n\n'
                        'Estado inicial: Pendiente.\n'
                        'El administrador podrá '
                        'marcarlo como atendido.\n\n'
                        'No se pudo enviar el '
                        'correo de confirmación, '
                        'pero tu pedido fue '
                        'registrado correctamente.',
            ),

            actions: [
              ElevatedButton(
                onPressed: () {
                  Navigator.pop(dialogContext);
                },

                child: const Text('Aceptar'),
              ),
            ],
          );
        },
      );

      if (!mounted) return;

      // =====================================================
      // REGRESAR AL CARRITO
      // =====================================================

      Navigator.pop(context, true);
    } catch (e) {
      if (!mounted) return;

      final mensaje = capturaConfirmada
          ? 'PayPal confirmó el pago, pero no se pudo registrar el pedido. No pagues de nuevo: reintenta con la misma orden o contacta al administrador.'
          : e is PaypalException
          ? e.code == 'CART_CHANGED'
                ? 'Hay una operación PayPal pendiente y el carrito cambió. Restaura el carrito o cancela la operación pendiente si aún no fue capturada.'
                : 'No fue posible procesar el pago con PayPal. Intenta nuevamente.'
          : e.toString().replaceFirst('Exception: ', '');

      mostrarMensaje(mensaje);
    } finally {
      final userId = SQLHelper.usuarioActualId;
      try {
        checkoutPendiente = userId == null
            ? null
            : await PaypalService.pending(userId);
      } catch (_) {
        /* Conservar la referencia para recuperar la operación. */
      }
      if (mounted) {
        setState(() {
          procesando = false;
        });
      }
    }
  }

  // =========================================================
  // MENSAJES
  // =========================================================

  void mostrarMensaje(String mensaje) {
    if (!mounted) return;

    ScaffoldMessenger.of(context)
        .showSnackBar(SnackBar(content: Text(mensaje)));
  }

  // =========================================================
  // INTERFAZ
  // =========================================================

  @override
  Widget build(BuildContext context) {
    final total = calcularTotal();

    return PopScope(
      canPop: !procesando,
      child: Scaffold(
        // =====================================================
        // APPBAR
        // =====================================================

        appBar: AppBar(title: const Text('Pagar y finalizar')),

        // =====================================================
        // BODY
        // =====================================================
        body: ResponsiveBody(
          maxWidth: 1200,
          child: cargando
              ? const Center(child: CircularProgressIndicator())
              : SingleChildScrollView(
                  padding: const EdgeInsets.all(20),

                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,

                    children: [
                      const Text(
                        'Ubicación de entrega',
                        style: TextStyle(
                          fontSize: 22,
                          fontWeight: FontWeight.bold,
                        ),
                      ),
                      const SizedBox(height: 15),
                      Card(
                        child: Padding(
                          padding: const EdgeInsets.all(20),
                          child: Row(
                            children: [
                              if (obteniendoUbicacion)
                                const CircularProgressIndicator()
                              else
                                Icon(
                                  latitud != null && longitud != null
                                      ? Icons.check_circle
                                      : Icons.location_off,
                                ),
                              const SizedBox(width: 15),
                              Expanded(
                                child: Text(
                                  obteniendoUbicacion
                                      ? 'Obteniendo ubicación...'
                                      : latitud != null && longitud != null
                                      ? 'Ubicación obtenida automáticamente'
                                      : errorUbicacion ?? 'No fue posible obtener tu ubicación.',
                                ),
                              ),
                            ],
                          ),
                        ),
                      ),
                      if (!obteniendoUbicacion &&
                          (latitud == null || longitud == null))
                        TextButton.icon(
                          onPressed: obtenerUbicacion,
                          icon: const Icon(Icons.refresh),
                          label: const Text('Reintentar obtener ubicación'),
                        ),
                      const SizedBox(height: 30),
                      // =========================================
                      // MÉTODO DE PAGO
                      // =========================================
                      const Text(
                        'Método de pago',
                        style: TextStyle(
                          fontSize: 22,
                          fontWeight: FontWeight.bold,
                        ),
                      ),

                      const SizedBox(height: 10),

                      const Card(
                        child: ListTile(
                          leading: Icon(Icons.payment),
                          title: Text(metodoPago),
                        ),
                      ),

                      if (checkoutPendiente != null) ...[
                        const Text(
                          'Hay una operación PayPal pendiente. Reutiliza esa orden para evitar otro cobro.',
                        ),
                        TextButton(
                          onPressed: procesando
                              ? null
                              : cancelarCheckoutPendiente,
                          child: const Text(
                            'Cancelar operación PayPal pendiente',
                          ),
                        ),
                      ],

                      const SizedBox(height: 30),

                      // =========================================
                      // RESUMEN
                      // =========================================
                      const Text(
                        'Resumen',
                        style: TextStyle(
                          fontSize: 22,
                          fontWeight: FontWeight.bold,
                        ),
                      ),

                      const SizedBox(height: 10),

                      Card(
                        child: Padding(
                          padding: const EdgeInsets.all(20),

                          child: Column(
                            children: [
                              Row(
                                mainAxisAlignment:
                                    MainAxisAlignment.spaceBetween,

                                children: [
                                  const Text('Productos'),
                                  Text(
                                    '\$${total.toStringAsFixed(2)} ${PaypalService.currency}',
                                  ),
                                ],
                              ),

                              const Divider(),

                              Row(
                                mainAxisAlignment:
                                    MainAxisAlignment.spaceBetween,

                                children: [
                                  const Text(
                                    'Total',
                                    style: TextStyle(
                                      fontSize: 20,
                                      fontWeight: FontWeight.bold,
                                    ),
                                  ),

                                  Text(
                                    '\$${total.toStringAsFixed(2)} ${PaypalService.currency}',

                                    style: const TextStyle(
                                      fontSize: 20,
                                      fontWeight: FontWeight.bold,
                                    ),
                                  ),
                                ],
                              ),
                            ],
                          ),
                        ),
                      ),

                      const SizedBox(height: 20),

                      // =========================================
                      // PAGAR
                      // =========================================
                      ElevatedButton.icon(
                        onPressed:
                            procesando ||
                                obteniendoUbicacion ||
                                latitud == null ||
                                longitud == null
                            ? null
                            : pagarYFinalizar,

                        icon: procesando
                            ? const SizedBox(
                                width: 20,
                                height: 20,
                                child: CircularProgressIndicator(
                                  strokeWidth: 2,
                                ),
                              )
                            : const Icon(Icons.lock),

                        label: Text(
                          procesando ? 'Procesando...' : 'Pagar y finalizar',
                        ),
                      ),
                      const SizedBox(height: 8),
                      const Text(
                        'Para confirmar la compra se solicitará la huella o el PIN del dispositivo.',
                        textAlign: TextAlign.center,
                      ),
                    ],
                  ),
                ),
        ),
      ),
    );
  }
}
