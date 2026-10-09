import 'package:flutter/material.dart';
import 'package:shared_preferences/shared_preferences.dart';

class ThemeController {
  static final ValueNotifier<ThemeMode> mode = ValueNotifier(ThemeMode.system);
  static final SharedPreferencesAsync _preferences = SharedPreferencesAsync();
  static int? _usuarioId;

  static String _clave(int usuarioId) => 'tema_usuario_$usuarioId';

  static Future<void> cargarUsuario(int usuarioId) async {
    _usuarioId = usuarioId;
    ThemeMode tema = ThemeMode.system;
    try {
      final valor = await _preferences.getString(_clave(usuarioId));
      tema = ThemeMode.values.firstWhere(
        (opcion) => opcion.name == valor,
        orElse: () => ThemeMode.system,
      );
    } catch (_) {
      // La preferencia no debe impedir que el usuario entre a la app.
    }
    if (_usuarioId == usuarioId) mode.value = tema;
  }

  static Future<void> cambiarTema(ThemeMode nuevoTema) async {
    final usuarioId = _usuarioId;
    if (usuarioId == null) throw StateError('No hay una sesión activa');
    await _preferences.setString(_clave(usuarioId), nuevoTema.name);
    if (_usuarioId == usuarioId) mode.value = nuevoTema;
  }

  static void cerrarSesion() {
    _usuarioId = null;
    mode.value = ThemeMode.system;
  }
}
