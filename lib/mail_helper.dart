import 'package:flutter/foundation.dart';

import 'dart:convert';

import 'package:mailer/mailer.dart';
import 'package:mailer/smtp_server.dart';

class MailHelper {
  // =========================================================
  // DATOS DEL CORREO
  // =========================================================

  static const String _username = String.fromEnvironment('SMTP_USERNAME');

  static const String _password = String.fromEnvironment('SMTP_PASSWORD');

  static SmtpServer get _smtpServer {
    if (_username.isEmpty || _password.isEmpty) {
      throw StateError(
        'Configura SMTP_USERNAME y SMTP_PASSWORD con '
        '--dart-define-from-file=app_config.local.json.',
      );
    }
    return gmail(_username, _password);
  }

  // =========================================================
  // ESCAPAR TEXTO PARA HTML
  // =========================================================
  //
  // Evita que caracteres especiales escritos por el usuario
  // rompan el HTML del correo.
  // =========================================================

  static String _html(dynamic valor) {
    return const HtmlEscape().convert(valor?.toString() ?? '');
  }

  static Future<void> enviarCodigoInicioSesion(
    String destino,
    String codigo,
  ) async {
    final message = Message()
      ..from = const Address(_username, 'Mi App')
      ..recipients.add(destino)
      ..subject = 'Código para iniciar sesión'
      ..text =
          'Tu código para iniciar sesión es: $codigo. '
          'Vence en 5 minutos. Si no intentaste iniciar sesión, ignora este mensaje.'
      ..html =
          '''
        <html><body style="font-family: Arial, sans-serif; padding: 20px">
          <h2>Código para iniciar sesión</h2>
          <p>Ingresa este código en la aplicación:</p>
          <p style="font-size: 28px; font-weight: bold">${_html(codigo)}</p>
          <p>Vence en 5 minutos. Si no intentaste iniciar sesión, ignora este mensaje.</p>
        </body></html>
      ''';
    await send(message, _smtpServer);
  }

  // =========================================================
  // RECUPERACIÓN DE CONTRASEÑA
  // =========================================================

  static Future<void> enviarRecuperacionPassword(
    String destino,
    String passwordTemporal,
  ) async {
    final message = Message()
      ..from = const Address(_username, 'Mi App')
      ..recipients.add(destino)
      ..subject = 'Recuperación de contraseña'
      ..text =
          'Tu contraseña temporal es: '
          '$passwordTemporal'
      ..html =
          '''
        <html>
          <body style="
            font-family: Arial, sans-serif;
            background-color: #f5f5f5;
            padding: 20px;
          ">

            <div style="
              max-width: 600px;
              margin: auto;
              background-color: white;
              padding: 25px;
              border: 1px solid #ddd;
              border-radius: 12px;
            ">

              <h1 style="
                text-align: center;
                color: #ff9800;
              ">
                Recuperación de contraseña
              </h1>

              <p>
                Se solicitó una recuperación
                de contraseña para tu cuenta.
              </p>

              <p>
                Tu nueva contraseña temporal es:
              </p>

              <h2 style="
                text-align: center;
                color: #ff5722;
              ">
                ${_html(passwordTemporal)}
              </h2>

              <p>
                Utiliza esta contraseña para
                iniciar sesión.
              </p>

              <p style="
                font-size: 12px;
                color: #777;
                text-align: center;
              ">
                Si no solicitaste este cambio,
                ignora este mensaje.
              </p>

            </div>

          </body>
        </html>
      ''';

    try {
      await send(message, _smtpServer);

      debugPrint(
        'Correo enviado correctamente '
        'a $destino',
      );
    } catch (e) {
      debugPrint('Error enviando correo: $e');

      rethrow;
    }
  }

  // =========================================================
  // CONFIRMACIÓN DE COMPRA
  // =========================================================

  static Future<void> enviarConfirmacionCompra({
    required String destino,
    required String nombreUsuario,
    required int pedidoId,
    required List<Map<String, dynamic>> productos,
    required double total,
    required Map<String, dynamic> direccion,
    required String metodoPago,
    required String estado,
    String? paypalOrderId,
    String? paypalCaptureId,
  }) async {
    final datosPaypalTexto = StringBuffer();
    final datosPaypalHtml = StringBuffer();
    if (metodoPago == 'PayPal') {
      final identificadores = {
        'ID de transacción PayPal': paypalCaptureId?.trim() ?? '',
        'ID de orden PayPal': paypalOrderId?.trim() ?? '',
      };
      for (final identificador in identificadores.entries) {
        if (identificador.value.isEmpty) continue;
        datosPaypalTexto.writeln(
          '${identificador.key}: ${identificador.value}',
        );
        datosPaypalHtml.write(
          '<p style="overflow-wrap: anywhere;">'
          '<strong>${_html(identificador.key)}:</strong> '
          '${_html(identificador.value)}</p>',
        );
      }
    }

    // =======================================================
    // GENERAR PRODUCTOS EN TEXTO PLANO
    // =======================================================

    final productosTexto = StringBuffer();

    for (final producto in productos) {
      final nombre = producto['nombre']?.toString() ?? 'Producto';

      final cantidad = (producto['cantidad'] as num).toInt();

      final precio = (producto['precio'] as num).toDouble();

      final subtotal = (producto['subtotal'] as num).toDouble();

      productosTexto.writeln(
        '- $nombre x$cantidad '
        '- \$${precio.toStringAsFixed(2)} c/u '
        '- Subtotal: '
        '\$${subtotal.toStringAsFixed(2)} MXN',
      );
    }

    // =======================================================
    // GENERAR PRODUCTOS EN HTML
    // =======================================================

    final productosHtml = StringBuffer();

    for (final producto in productos) {
      final nombre = producto['nombre']?.toString() ?? 'Producto';

      final cantidad = (producto['cantidad'] as num).toInt();

      final precio = (producto['precio'] as num).toDouble();

      final subtotal = (producto['subtotal'] as num).toDouble();

      productosHtml.write('''
        <tr>
          <td style="
            padding: 10px;
            border-bottom: 1px solid #ddd;
          ">
            ${_html(nombre)}
          </td>

          <td style="
            padding: 10px;
            text-align: center;
            border-bottom: 1px solid #ddd;
          ">
            $cantidad
          </td>

          <td style="
            padding: 10px;
            text-align: right;
            border-bottom: 1px solid #ddd;
          ">
            \$${precio.toStringAsFixed(2)}
          </td>

          <td style="
            padding: 10px;
            text-align: right;
            border-bottom: 1px solid #ddd;
          ">
            \$${subtotal.toStringAsFixed(2)}
          </td>
        </tr>
        ''');
    }

    // =======================================================
    // DATOS DE LA DIRECCIÓN
    // =======================================================

    final nombreDireccion =
        direccion['nombre_direccion']?.toString() ?? 'Dirección de entrega';

    final receptor = direccion['nombre_receptor']?.toString() ?? '';

    final telefono = direccion['telefono']?.toString() ?? '';

    final calle = direccion['calle']?.toString() ?? '';

    final numeroExterior = direccion['numero_exterior']?.toString() ?? '';

    final numeroInterior = direccion['numero_interior']?.toString() ?? '';

    final colonia = direccion['colonia']?.toString() ?? '';

    final codigoPostal = direccion['codigo_postal']?.toString() ?? '';

    final ciudad = direccion['ciudad']?.toString() ?? '';

    final estadoDireccion = direccion['estado']?.toString() ?? '';

    final referencias = direccion['referencias']?.toString() ?? '';

    final indicaciones = direccion['indicaciones']?.toString() ?? '';

    // =======================================================
    // TEXTO PLANO
    // =======================================================

    final textoPlano =
        '''
Hola $nombreUsuario:

Tu compra se realizó correctamente.

PEDIDO
Número: #$pedidoId
Estado: $estado
Método de pago: $metodoPago
${datosPaypalTexto.toString()}

PRODUCTOS
${productosTexto.toString()}

TOTAL
\$${total.toStringAsFixed(2)} MXN

DIRECCIÓN DE ENTREGA
$nombreDireccion
$calle $numeroExterior${numeroInterior.isNotEmpty ? ', Int. $numeroInterior' : ''}
$colonia
$ciudad, $estadoDireccion
CP $codigoPostal

Receptor: $receptor
Teléfono: $telefono

${referencias.isNotEmpty ? 'Referencias: $referencias' : ''}
${indicaciones.isNotEmpty ? 'Indicaciones: $indicaciones' : ''}

Tu pedido fue recibido correctamente
y está pendiente de ser atendido
por el administrador.

Gracias por tu compra.
''';

    // =======================================================
    // MENSAJE
    // =======================================================

    final message = Message()
      ..from = const Address(_username, 'Mi App')
      ..recipients.add(destino)
      ..subject = 'Compra realizada - Pedido #$pedidoId'
      ..text = textoPlano
      ..html =
          '''
<html>

<body style="
  margin: 0;
  padding: 20px;
  background-color: #f5f5f5;
  font-family: Arial, sans-serif;
">

<div style="
  max-width: 650px;
  margin: auto;
  background-color: white;
  border-radius: 14px;
  overflow: hidden;
  border: 1px solid #ddd;
">

  <!-- CABECERA -->

  <div style="
    background-color: #673ab7;
    color: white;
    padding: 25px;
    text-align: center;
  ">

    <h1 style="
      margin: 0;
    ">
      Compra realizada
    </h1>

    <p style="
      margin-bottom: 0;
    ">
      Pedido #$pedidoId
    </p>

  </div>


  <div style="
    padding: 25px;
  ">

    <h2>
      Hola ${_html(nombreUsuario)}
    </h2>

    <p>
      Tu compra se realizó correctamente.
      Hemos recibido tu pedido.
    </p>


    <!-- ESTADO -->

    <div style="
      background-color: #fff3cd;
      padding: 15px;
      border-radius: 10px;
      margin-top: 20px;
      margin-bottom: 25px;
    ">

      <strong>
        Estado del pedido:
      </strong>

      ${_html(estado)}

      <br><br>

      Tu pedido está pendiente de ser
      atendido por el administrador.

    </div>


    <!-- PRODUCTOS -->

    <h2>
      Productos
    </h2>

    <table style="
      width: 100%;
      border-collapse: collapse;
    ">

      <thead>

        <tr style="
          background-color: #f0f0f0;
        ">

          <th style="
            padding: 10px;
            text-align: left;
          ">
            Producto
          </th>

          <th style="
            padding: 10px;
          ">
            Cantidad
          </th>

          <th style="
            padding: 10px;
            text-align: right;
          ">
            Precio
          </th>

          <th style="
            padding: 10px;
            text-align: right;
          ">
            Subtotal
          </th>

        </tr>

      </thead>

      <tbody>

        ${productosHtml.toString()}

      </tbody>

    </table>


    <!-- TOTAL -->

    <div style="
      margin-top: 20px;
      font-size: 22px;
      text-align: right;
    ">

      <strong>
        Total:
        \$${total.toStringAsFixed(2)}
        MXN
      </strong>

    </div>


    <!-- PAGO -->

    <h2 style="
      margin-top: 30px;
    ">
      Método de pago
    </h2>

    <p>
      ${_html(metodoPago)}
    </p>

    ${datosPaypalHtml.toString()}


    <!-- DIRECCIÓN -->

    <h2 style="
      margin-top: 30px;
    ">
      Dirección de entrega
    </h2>

    <div style="
      background-color: #f7f7f7;
      padding: 15px;
      border-radius: 10px;
    ">

      <strong>
        ${_html(nombreDireccion)}
      </strong>

      <br><br>

      ${_html(calle)}
      ${_html(numeroExterior)}

      ${numeroInterior.isNotEmpty ? '<br>Interior: ${_html(numeroInterior)}' : ''}

      <br>

      ${_html(colonia)}

      <br>

      ${_html(ciudad)},
      ${_html(estadoDireccion)}

      <br>

      CP ${_html(codigoPostal)}

      <br><br>

      <strong>
        Recibe:
      </strong>

      ${_html(receptor)}

      <br>

      <strong>
        Teléfono:
      </strong>

      ${_html(telefono)}

      ${referencias.isNotEmpty ? '''
        <br><br>

        <strong>
          Referencias:
        </strong>

        ${_html(referencias)}
      ''' : ''}

      ${indicaciones.isNotEmpty ? '''
        <br><br>

        <strong>
          Indicaciones:
        </strong>

        ${_html(indicaciones)}
      ''' : ''}

    </div>


    <p style="
      margin-top: 30px;
      text-align: center;
      color: #666;
    ">
      Gracias por tu compra.
    </p>

  </div>

</div>

</body>

</html>
''';

    // =======================================================
    // ENVIAR
    // =======================================================

    try {
      await send(message, _smtpServer);

      debugPrint(
        'Confirmación del pedido '
        '#$pedidoId enviada a $destino',
      );
    } catch (e) {
      debugPrint(
        'Error enviando confirmación '
        'de compra: $e',
      );

      rethrow;
    }
  }
}
