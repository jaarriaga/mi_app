import 'package:flutter/material.dart';
import 'package:logging/logging.dart';

import 'screens/login_page.dart';
import 'theme_controller.dart';

void main() {
  // =========================================================
  // ACTIVAR LOGS
  // =========================================================

  Logger.root.level = Level.ALL;

  Logger.root.onRecord.listen((record) {
    debugPrint(
      '${record.level.name}: '
      '${record.loggerName}: '
      '${record.message}',
    );
  });

  // =========================================================
  // INICIAR APP
  // =========================================================

  runApp(const MyApp());
}

class MyApp extends StatelessWidget {
  const MyApp({super.key});

  @override
  Widget build(BuildContext context) {
    return ValueListenableBuilder<ThemeMode>(
      valueListenable: ThemeController.mode,
      builder: (context, mode, child) => MaterialApp(
        debugShowCheckedModeBanner: false,
        theme: ThemeData.light(),
        darkTheme: ThemeData.dark(),
        themeMode: mode,
        home: child,
      ),
      child: const LoginPage(),
    );
  }
}
