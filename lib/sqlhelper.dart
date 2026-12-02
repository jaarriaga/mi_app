import 'dart:math';

import 'package:path/path.dart';

import 'package:sqflite/sqflite.dart';

import 'package:bcrypt/bcrypt.dart';

import 'services/paypal_service.dart';
import 'services/gestopago_repository.dart';
import 'services/gestopago_service.dart';
import 'models/servicio_gestopago_model.dart';
import 'services/backend_config.dart';
import 'services/app_backend.dart';
import 'services/browser_catalog_repository.dart';

class SQLHelper {
  static const List<Map<String, Object>> _productosIniciales = [
    {
      'id': 1,
      'nombre': 'Mouse Gamer RGB',
      'descripcion': 'Mouse óptico con iluminación RGB',
      'precio': 450.0,
      'stock': 15,
      'imagen': 'https://elecvapedog.com/wp-content/uploads/2023/08/35066266648606.jpg',
    },
    {
      'id': 2,
      'nombre': 'Teclado Mecánico',
      'descripcion': 'Teclado mecánico con retroiluminación',
      'precio': 850.0,
      'stock': 10,
      'imagen': 'https://images.kabum.com.br/produtos/fotos/472045/teclado-mecanico-gamer-kbm-gaming-tg600-preto-60-e-abnt2-rgb-switch-gateron-brown-kgtg600ptma_1713282992_original.jpg',
    },
    {
      'id': 3,
      'nombre': 'Audífonos Bluetooth',
      'descripcion': 'Audífonos inalámbricos con micrófono',
      'precio': 699.0,
      'stock': 19,
      'imagen': 'https://m.media-amazon.com/images/I/61Wcaid2vML._AC_.jpg',
    },
    {
      'id': 4,
      'nombre': 'Memoria USB 64 GB',
      'descripcion': 'USB 3.0 de 64 GB',
      'precio': 180.0,
      'stock': 35,
      'imagen': 'https://cdn.shopify.com/s/files/1/0028/6284/1945/products/pendrive-kingston-dt100g3-64gb-usb-30-D_NQ_NP_787581-MLA32558732534_102019-F_1600x.jpg?v=1595963424',
    },
    {
      'id': 5,
      'nombre': 'Disco SSD 1 TB',
      'descripcion': 'Unidad SSD de 1 TB',
      'precio': 1599.0,
      'stock': 7,
      'imagen': 'https://http2.mlstatic.com/D_NQ_NP_615922-MLA50219807767_062022-F.jpg',
    },
    {
      'id': 6,
      'nombre': 'Bocina Bluetooth',
      'descripcion': 'Bocina portátil recargable',
      'precio': 599.0,
      'stock': 14,
      'imagen': 'https://p.globalsources.com/IMAGES/PDT/B1194411749/TWS-Bluetooth-speaker.jpg',
    },
  ];

  // =========================================================

  // USUARIO QUE TIENE LA SESIÓN ACTUAL

  // =========================================================

  static int? _usuarioActualId;

  static int? get usuarioActualId => _usuarioActualId;
  static bool get usaBackend => BackendConfig.useServerStorage;
  static final BrowserCatalogRepository _browserCatalog =
      BrowserCatalogRepository();

  static Future<GestopagoRepository> repositorioServicios() async =>
      usaBackend ? _browserCatalog : GestopagoRepository(await db());
  static Future<void> guardarCatalogoServicios(
    CatalogoGestopago catalogo,
  ) async => (await repositorioServicios()).sincronizar(catalogo);
  static Future<List<ServicioGestopago>> consultarServicios({
    int? categoria,
    int? proveedor,
    String busqueda = '',
    int limit = 50,
    int offset = 0,
  }) async => (await repositorioServicios()).consultar(
    categoria: categoria,
    proveedor: proveedor,
    busqueda: busqueda,
    limit: limit,
    offset: offset,
  );
  static Future<ServicioGestopago?> obtenerServicio(int idProducto) async =>
      (await repositorioServicios()).obtener(idProducto);

  static void cerrarSesion() {
    GestopagoService.cerrarSesion(revocar: true);
    _usuarioActualId = null;
    _browserCatalog.clear();
  }

  // =========================================================

  // BASE DE DATOS

  // =========================================================

  static Future<Database> db() async {
    if (usaBackend) {
      throw UnsupportedError(
        'El almacenamiento compartido se administra en el backend',
      );
    }
    final ruta = join(await getDatabasesPath(), 'mi_app.db');

    return openDatabase(
      ruta,

      // =====================================================

      // VERSIÓN ACTUAL DE LA BASE DE DATOS

      // =====================================================
      version: 8,

      // =====================================================

      // ACTIVA LLAVES FORÁNEAS

      // =====================================================
      onConfigure: (database) async {
        await database.execute('PRAGMA foreign_keys = ON');
      },

      // =====================================================

      // CREACIÓN INICIAL DE LA BASE DE DATOS

      // =====================================================
      onCreate: (database, version) async {
        await GestopagoRepository.crearTablas(database);
        // ===============================================

        // TABLA DE ROLES

        // ===============================================

        await database.execute("""

          CREATE TABLE rol_permiso (

            id INTEGER PRIMARY KEY,

            rol TEXT NOT NULL

          )

        """);

        // ===============================================

        // TABLA DE USUARIOS

        // ===============================================

        await database.execute("""

          CREATE TABLE user_app(

            id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,



            nombre TEXT NOT NULL,



            desc TEXT,



            pass TEXT NOT NULL,



            correo TEXT NOT NULL UNIQUE,



            role_id INTEGER NOT NULL,



            token_recuperacion TEXT,



            token_expiracion TIMESTAMP,



            codigo_verificacion TEXT,



            codigo_expiracion TIMESTAMP,



            createdAT TIMESTAMP NOT NULL

              DEFAULT CURRENT_TIMESTAMP,



            FOREIGN KEY(role_id)

              REFERENCES rol_permiso(id)

          )

        """);

        // ===============================================

        // TABLA DE PRODUCTOS

        // ===============================================

        await database.execute("""

          CREATE TABLE producto(

            id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,



            nombre TEXT NOT NULL,



            descripcion TEXT,



            precio REAL NOT NULL,



            stock INTEGER NOT NULL,



            imagen TEXT,



            createdAT TIMESTAMP NOT NULL

              DEFAULT CURRENT_TIMESTAMP

          )

        """);

        // ===============================================

        // TABLA DE DIRECCIONES

        // ===============================================

        await database.execute("""

          CREATE TABLE direccion(

            id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,



            usuario_id INTEGER NOT NULL,



            nombre_direccion TEXT NOT NULL,



            nombre_receptor TEXT NOT NULL,



            telefono TEXT NOT NULL,



            calle TEXT NOT NULL,



            numero_exterior TEXT NOT NULL,



            numero_interior TEXT,



            colonia TEXT NOT NULL,



            codigo_postal TEXT NOT NULL,



            ciudad TEXT NOT NULL,



            estado TEXT NOT NULL,



            referencias TEXT,



            indicaciones TEXT,



            latitud REAL,



            longitud REAL,



            predeterminada INTEGER NOT NULL

              DEFAULT 0,



            createdAT TIMESTAMP NOT NULL

              DEFAULT CURRENT_TIMESTAMP,



            FOREIGN KEY(usuario_id)

              REFERENCES user_app(id)

              ON DELETE CASCADE

          )

        """);

        // ===============================================

        // TABLA CARRITO

        // ===============================================

        await database.execute("""

          CREATE TABLE carrito(

            id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,



            usuario_id INTEGER NOT NULL,



            producto_id INTEGER NOT NULL,



            cantidad INTEGER NOT NULL,



            createdAT TIMESTAMP NOT NULL

              DEFAULT CURRENT_TIMESTAMP,



            FOREIGN KEY(usuario_id)

              REFERENCES user_app(id)

              ON DELETE CASCADE,



            FOREIGN KEY(producto_id)

              REFERENCES producto(id)

              ON DELETE CASCADE,



            UNIQUE(usuario_id, producto_id)

          )

        """);

        // ===============================================

        // TABLA PEDIDO

        // ===============================================

        await database.execute("""

          CREATE TABLE pedido(

            id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,



            usuario_id INTEGER NOT NULL,



            total REAL NOT NULL,



            estado TEXT NOT NULL

              DEFAULT 'Pendiente',



            direccion_id INTEGER,



            direccion_nombre_receptor TEXT,



            direccion_telefono TEXT,



            direccion_calle TEXT,



            direccion_numero_exterior TEXT,



            direccion_numero_interior TEXT,



            direccion_colonia TEXT,



            direccion_codigo_postal TEXT,



            direccion_ciudad TEXT,



            direccion_estado TEXT,



            direccion_referencias TEXT,



            direccion_indicaciones TEXT,



            direccion_latitud REAL,



            direccion_longitud REAL,



            metodo_pago TEXT,
            paypal_order_id TEXT UNIQUE,
            paypal_capture_id TEXT UNIQUE,
            estado_pago TEXT,



            createdAT TIMESTAMP NOT NULL

              DEFAULT CURRENT_TIMESTAMP,



            FOREIGN KEY(usuario_id)

              REFERENCES user_app(id)

          )

        """);

        // ===============================================

        // TABLA DETALLE PEDIDO

        // ===============================================

        await database.execute("""

          CREATE TABLE detalle_pedido(

            id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,



            pedido_id INTEGER NOT NULL,



            producto_id INTEGER,



            nombre_producto TEXT NOT NULL,



            cantidad INTEGER NOT NULL,



            precio_unitario REAL NOT NULL,



            subtotal REAL NOT NULL,



            FOREIGN KEY(pedido_id)

              REFERENCES pedido(id)

              ON DELETE CASCADE,



            FOREIGN KEY(producto_id)

              REFERENCES producto(id)

              ON DELETE SET NULL

          )

        """);

        // ===============================================

        // ROLES INICIALES

        // ===============================================

        await database.insert('rol_permiso', {'id': 1, 'rol': 'Administrador'});

        await database.insert('rol_permiso', {'id': 2, 'rol': 'Usuario'});

        // ===============================================

        // ADMINISTRADOR INICIAL

        // ===============================================

        const adminEmail = String.fromEnvironment('INITIAL_ADMIN_EMAIL');
        const adminPassword = String.fromEnvironment('INITIAL_ADMIN_PASSWORD');
        if (adminEmail.isEmpty || adminPassword.isEmpty) {
          throw Exception(
            'Configura INITIAL_ADMIN_EMAIL e INITIAL_ADMIN_PASSWORD con --dart-define-from-file=app_config.local.json antes de crear la base de datos.',
          );
        }
        final adminHash = hashearPassword(adminPassword);

        await database.insert('user_app', {
          'nombre': 'Administrador',

          'desc': 'Administrador principal',

          'pass': adminHash,

          'correo': adminEmail,

          'role_id': 1,
        });

        for (final producto in _productosIniciales) {
          await database.insert('producto', producto);
        }
      },

      // =====================================================

      // ACTUALIZACIONES DE LA BASE DE DATOS

      // =====================================================
      onUpgrade: (database, oldVersion, newVersion) async {
        // =====================================================

        // VERSIÓN 2

        // PRODUCTOS

        // =====================================================

        if (oldVersion < 2) {
          await database.execute("""

            CREATE TABLE IF NOT EXISTS producto(

              id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,



              nombre TEXT NOT NULL,



              descripcion TEXT,



              precio REAL NOT NULL,



              stock INTEGER NOT NULL,



              imagen TEXT,



              createdAT TIMESTAMP NOT NULL

                DEFAULT CURRENT_TIMESTAMP

            )

          """);
        }

        // =====================================================

        // VERSIÓN 3

        // CARRITO Y PEDIDOS

        // =====================================================

        if (oldVersion < 3) {
          await database.execute("""

            CREATE TABLE IF NOT EXISTS carrito(

              id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,



              usuario_id INTEGER NOT NULL,



              producto_id INTEGER NOT NULL,



              cantidad INTEGER NOT NULL,



              createdAT TIMESTAMP NOT NULL

                DEFAULT CURRENT_TIMESTAMP,



              FOREIGN KEY(usuario_id)

                REFERENCES user_app(id)

                ON DELETE CASCADE,



              FOREIGN KEY(producto_id)

                REFERENCES producto(id)

                ON DELETE CASCADE,



              UNIQUE(usuario_id, producto_id)

            )

          """);

          await database.execute("""

            CREATE TABLE IF NOT EXISTS pedido(

              id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,



              usuario_id INTEGER NOT NULL,



              total REAL NOT NULL,



              estado TEXT NOT NULL

                DEFAULT 'Pendiente',



              createdAT TIMESTAMP NOT NULL

                DEFAULT CURRENT_TIMESTAMP,



              FOREIGN KEY(usuario_id)

                REFERENCES user_app(id)

            )

          """);

          await database.execute("""

            CREATE TABLE IF NOT EXISTS detalle_pedido(

              id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,



              pedido_id INTEGER NOT NULL,



              producto_id INTEGER,



              nombre_producto TEXT NOT NULL,



              cantidad INTEGER NOT NULL,



              precio_unitario REAL NOT NULL,



              subtotal REAL NOT NULL,



              FOREIGN KEY(pedido_id)

                REFERENCES pedido(id)

                ON DELETE CASCADE,



              FOREIGN KEY(producto_id)

                REFERENCES producto(id)

                ON DELETE SET NULL

            )

          """);
        }

        // =====================================================

        // VERSIÓN 4

        // DIRECCIONES Y DIRECCIÓN DEL PEDIDO

        // =====================================================

        if (oldVersion < 4) {
          await database.execute("""

            CREATE TABLE IF NOT EXISTS direccion(

              id INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL,



              usuario_id INTEGER NOT NULL,



              nombre_direccion TEXT NOT NULL,



              nombre_receptor TEXT NOT NULL,



              telefono TEXT NOT NULL,



              calle TEXT NOT NULL,



              numero_exterior TEXT NOT NULL,



              numero_interior TEXT,



              colonia TEXT NOT NULL,



              codigo_postal TEXT NOT NULL,



              ciudad TEXT NOT NULL,



              estado TEXT NOT NULL,



              referencias TEXT,



              indicaciones TEXT,



              latitud REAL,



              longitud REAL,



              predeterminada INTEGER NOT NULL

                DEFAULT 0,



              createdAT TIMESTAMP NOT NULL

                DEFAULT CURRENT_TIMESTAMP,



              FOREIGN KEY(usuario_id)

                REFERENCES user_app(id)

                ON DELETE CASCADE

            )

          """);

          await database.execute(
            'ALTER TABLE pedido '
            'ADD COLUMN direccion_id INTEGER',
          );

          await database.execute(
            'ALTER TABLE pedido '
            'ADD COLUMN direccion_nombre_receptor TEXT',
          );

          await database.execute(
            'ALTER TABLE pedido '
            'ADD COLUMN direccion_telefono TEXT',
          );

          await database.execute(
            'ALTER TABLE pedido '
            'ADD COLUMN direccion_calle TEXT',
          );

          await database.execute(
            'ALTER TABLE pedido '
            'ADD COLUMN direccion_numero_exterior TEXT',
          );

          await database.execute(
            'ALTER TABLE pedido '
            'ADD COLUMN direccion_numero_interior TEXT',
          );

          await database.execute(
            'ALTER TABLE pedido '
            'ADD COLUMN direccion_colonia TEXT',
          );

          await database.execute(
            'ALTER TABLE pedido '
            'ADD COLUMN direccion_codigo_postal TEXT',
          );

          await database.execute(
            'ALTER TABLE pedido '
            'ADD COLUMN direccion_ciudad TEXT',
          );

          await database.execute(
            'ALTER TABLE pedido '
            'ADD COLUMN direccion_estado TEXT',
          );

          await database.execute(
            'ALTER TABLE pedido '
            'ADD COLUMN direccion_referencias TEXT',
          );

          await database.execute(
            'ALTER TABLE pedido '
            'ADD COLUMN direccion_indicaciones TEXT',
          );

          await database.execute(
            'ALTER TABLE pedido '
            'ADD COLUMN direccion_latitud REAL',
          );

          await database.execute(
            'ALTER TABLE pedido '
            'ADD COLUMN direccion_longitud REAL',
          );

          await database.execute(
            'ALTER TABLE pedido '
            'ADD COLUMN metodo_pago TEXT',
          );
        }

        if (oldVersion < 6) {
          final columns = await database.rawQuery('PRAGMA table_info(pedido)');
          for (final name in [
            'paypal_order_id',
            'paypal_capture_id',
            'estado_pago',
          ]) {
            if (!columns.any((column) => column['name'] == name)) {
              await database.execute(
                'ALTER TABLE pedido ADD COLUMN $name TEXT',
              );
            }
          }
          await database.execute(
            'CREATE UNIQUE INDEX IF NOT EXISTS pedido_paypal_order_unique ON pedido(paypal_order_id)',
          );
          await database.execute(
            'CREATE UNIQUE INDEX IF NOT EXISTS pedido_paypal_capture_unique ON pedido(paypal_capture_id)',
          );
        }

        if (oldVersion < 7) {
          await GestopagoRepository.crearTablas(database);
        }
        if (oldVersion < 8) {
          await GestopagoRepository.crearTablaLogos(database);
        }

        // En instalaciones existentes solo agrega el catálogo si aún está vacío.
        if (oldVersion < 5) {
          final conteo = await database.rawQuery(
            'SELECT COUNT(*) AS total FROM producto',
          );
          if ((conteo.first['total'] as int) == 0) {
            for (final producto in _productosIniciales) {
              await database.insert('producto', producto);
            }
          }
        }
      },
    );
  }

  // =========================================================

  // =========================================================

  //

  //                  CRUD USUARIOS

  //

  // =========================================================

  // =========================================================

  // =========================================================

  // CREATE

  // =========================================================

  static Future<int> crearUsuario({
    required String nombre,

    String? descripcion,

    required String password,

    required String correo,

    required int roleId,
  }) async {
    if (usaBackend) {
      return (await AppBackend.request(
            'auth/register',
            public: true,
            body: {
              'nombre': nombre,
              'descripcion': descripcion,
              'correo': correo,
              'password': password,
            },
          ))['id']
          as int;
    }

    final database = await db();

    final passwordHash = hashearPassword(password);

    final datos = {
      'nombre': nombre,
      'desc': descripcion,
      'pass': passwordHash,
      'correo': correo,
      'role_id': roleId,
    };

    return await database.insert('user_app', datos);
  }

  // =========================================================

  // OBTENER TODOS LOS USUARIOS

  // =========================================================

  static Future<List<Map<String, dynamic>>> obtenerUsuarios() async {
    if (usaBackend) return AppBackend.rows('obtenerUsuarios');

    final database = await db();

    return await database.query('user_app', orderBy: 'id ASC');
  }

  // =========================================================

  // OBTENER USUARIO POR ID

  // =========================================================

  static Future<Map<String, dynamic>?> obtenerUsuarioPorId(int id) async {
    if (usaBackend) return AppBackend.row('obtenerUsuarioPorId', {'id': id});

    final database = await db();

    final resultado = await database.query(
      'user_app',
      where: 'id = ?',
      whereArgs: [id],
      limit: 1,
    );

    if (resultado.isEmpty) {
      return null;
    }

    return resultado.first;
  }

  // =========================================================

  // OBTENER USUARIOS CON ROL

  // =========================================================

  static Future<List<Map<String, dynamic>>> obtenerUsuariosConRol() async {
    if (usaBackend) return AppBackend.rows('obtenerUsuariosConRol');

    final database = await db();

    return await database.rawQuery("""

      SELECT

        user_app.id,

        user_app.nombre,

        user_app.desc,

        user_app.correo,

        user_app.role_id,

        rol_permiso.rol,

        user_app.createdAT



      FROM user_app



      INNER JOIN rol_permiso

        ON user_app.role_id =

          rol_permiso.id



      ORDER BY user_app.id ASC

    """);
  }

  // =========================================================

  // ACTUALIZAR USUARIO

  // =========================================================

  static Future<int> actualizarUsuarioCompleto({
    required int id,

    required String nombre,

    required String descripcion,

    required String correo,

    required String password,

    required int roleId,
  }) async {
    if (usaBackend) {
      return AppBackend.integer('actualizarUsuarioCompleto', {
        'id': id,
        'nombre': nombre,
        'descripcion': descripcion,
        'correo': correo,
        'password': password,
        'roleId': roleId,
      });
    }

    final database = await db();

    // Administrador no puede editarse desde

    // el CRUD administrativo.

    if (_usuarioActualId == null) {
      return 0;
    }

    if (id == _usuarioActualId) {
      return 0;
    }

    if (password.isEmpty) {
      return await database.update(
        'user_app',

        {
          'nombre': nombre,
          'desc': descripcion,
          'correo': correo,
          'role_id': roleId,
        },

        where: 'id = ?',

        whereArgs: [id],
      );
    }

    final nuevoHash = hashearPassword(password);

    return await database.update(
      'user_app',

      {
        'nombre': nombre,
        'desc': descripcion,
        'correo': correo,
        'pass': nuevoHash,
        'role_id': roleId,
      },

      where: 'id = ?',

      whereArgs: [id],
    );
  }

  // =========================================================

  // ELIMINAR USUARIO

  // =========================================================

  static Future<int> eliminarUsuario(int id) async {
    if (usaBackend) return AppBackend.integer('eliminarUsuario', {'id': id});

    final database = await db();

    if (_usuarioActualId == null) {
      return 0;
    }

    if (id == _usuarioActualId) {
      return 0;
    }

    return await database.delete('user_app', where: 'id = ?', whereArgs: [id]);
  }

  // =========================================================

  // OBTENER ROLES

  // =========================================================

  static Future<List<Map<String, dynamic>>> obtenerRoles() async {
    if (usaBackend) return AppBackend.rows('obtenerRoles');

    final database = await db();

    return await database.query('rol_permiso', orderBy: 'id ASC');
  }

  // =========================================================

  // VALIDAR CORREO

  // =========================================================

  static Future<bool> existeCorreo(String correo) async {
    if (usaBackend) {
      return false; // Duplicate protection is enforced by server registration.
    }

    final database = await db();

    final resultado = await database.query(
      'user_app',

      columns: ['id'],

      where: 'correo = ?',

      whereArgs: [correo],

      limit: 1,
    );

    return resultado.isNotEmpty;
  }

  // =========================================================

  // VALIDAR CORREO AL EDITAR

  // =========================================================

  static Future<bool> existeCorreoEnOtroUsuario({
    required String correo,
    required int usuarioId,
  }) async {
    if (usaBackend) {
      return await AppBackend.rpc('existeCorreoEnOtroUsuario', {
        'correo': correo,
        'usuarioId': usuarioId,
      }) as bool;
    }

    final database = await db();

    final resultado = await database.query(
      'user_app',

      columns: ['id'],

      where: 'correo = ? AND id != ?',

      whereArgs: [correo, usuarioId],

      limit: 1,
    );

    return resultado.isNotEmpty;
  }

  // =========================================================

  // LOGIN

  // =========================================================

  static Future<Map<String, dynamic>?> iniciarSesion({
    required String correo,
    required String password,
  }) async {
    if (usaBackend) {
      cerrarSesion();
      try {
        return await AppBackend.request(
          'auth/login',
          public: true,
          body: {'correo': correo, 'password': password},
        );
      } on AppBackendException catch (e) {
        if (e.code == 'APP_INVALID_CREDENTIALS') return null;
        rethrow;
      }
    }

    // La contraseña solo inicia el desafío; la sesión se activa al validar el código.
    GestopagoService.cerrarSesion(revocar: true);
    _usuarioActualId = null;
    final database = await db();

    final resultado = await database.rawQuery(
      """

      SELECT

        user_app.id,

        user_app.nombre,

        user_app.desc,

        user_app.correo,

        user_app.pass,

        user_app.role_id,

        rol_permiso.rol,

        user_app.createdAT



      FROM user_app



      INNER JOIN rol_permiso

        ON user_app.role_id =

          rol_permiso.id



      WHERE user_app.correo = ?



      LIMIT 1

      """,

      [correo],
    );

    if (resultado.isEmpty) {
      _usuarioActualId = null;

      return null;
    }

    final usuario = resultado.first;

    final String hashGuardado = usuario['pass'].toString();

    final bool passwordCorrecta = BCrypt.checkpw(password, hashGuardado);

    if (!passwordCorrecta) {
      _usuarioActualId = null;

      return null;
    }

    return {
      'id': usuario['id'],
      'correo': usuario['correo'],
      'role_id': usuario['role_id'],
    };
  }

  /// Solo se llama después de verificar el desafío de correo en el backend.
  /// Los roles de la tienda siguen perteneciendo a la base local existente.
  static Future<int?> confirmarInicioSesionServidor(
    int usuarioId,
    String correo,
  ) async {
    if (usaBackend) {
      final version = GestopagoService.versionSesion;
      if (!GestopagoService.sesionVerificada(usuarioId, correo)) return null;
      final profile = await AppBackend.request('profile');
      if (profile['id'] != usuarioId ||
          profile['correo'] != correo.toLowerCase() ||
          version != GestopagoService.versionSesion) {
        return null;
      }
      _usuarioActualId = usuarioId;
      return profile['role_id'] as int;
    }

    final version = GestopagoService.versionSesion;
    if (!GestopagoService.sesionVerificada(usuarioId, correo)) return null;
    final database = await db();
    final rows = await database.query(
      'user_app',
      columns: ['role_id'],
      where: 'id = ? AND lower(correo) = ?',
      whereArgs: [usuarioId, correo.toLowerCase()],
      limit: 1,
    );
    if (rows.isEmpty || version != GestopagoService.versionSesion) return null;
    await borrarCodigoInicioSesion(usuarioId);
    if (version != GestopagoService.versionSesion ||
        !GestopagoService.sesionVerificada(usuarioId, correo)) {
      return null;
    }
    _usuarioActualId = usuarioId;
    return rows.first['role_id'] as int;
  }

  static Future<String> crearCodigoInicioSesion(int usuarioId) async {
    if (usaBackend) {
      throw StateError('El c?digo se genera exclusivamente en el servidor');
    }

    final codigo = Random.secure().nextInt(1000000).toString().padLeft(6, '0');
    final expiracion = DateTime.now().toUtc().add(const Duration(minutes: 5));
    final database = await db();
    final actualizados = await database.update(
      'user_app',
      {
        'codigo_verificacion': '0|${BCrypt.hashpw(codigo, BCrypt.gensalt())}',
        'codigo_expiracion': expiracion.toIso8601String(),
      },
      where: 'id = ?',
      whereArgs: [usuarioId],
    );
    if (actualizados != 1) throw StateError('Usuario no encontrado');
    return codigo;
  }

  static Future<void> borrarCodigoInicioSesion(int usuarioId) async {
    if (usaBackend) return;

    final database = await db();
    await database.update(
      'user_app',
      {'codigo_verificacion': null, 'codigo_expiracion': null},
      where: 'id = ?',
      whereArgs: [usuarioId],
    );
  }

  /// Devuelve el rol solo cuando el código es válido y sigue vigente.
  static Future<int?> verificarCodigoInicioSesion(
    int usuarioId,
    String codigo,
  ) async {
    if (usaBackend) throw StateError('Verifica el desaf?o del servidor');

    if (!RegExp(r'^\d{6}$').hasMatch(codigo)) return null;
    final database = await db();
    final roleId = await database.transaction<int?>((txn) async {
      final rows = await txn.query(
        'user_app',
        columns: ['role_id', 'codigo_verificacion', 'codigo_expiracion'],
        where: 'id = ?',
        whereArgs: [usuarioId],
        limit: 1,
      );
      if (rows.isEmpty) return null;
      final row = rows.first;
      final guardado = row['codigo_verificacion'] as String?;
      final expiracion = DateTime.tryParse(
        row['codigo_expiracion']?.toString() ?? '',
      );
      if (guardado == null || expiracion == null) return null;
      Future<void> borrar() => txn.update(
        'user_app',
        {'codigo_verificacion': null, 'codigo_expiracion': null},
        where: 'id = ?',
        whereArgs: [usuarioId],
      );
      if (!DateTime.now().toUtc().isBefore(expiracion)) {
        await borrar();
        return null;
      }
      final partes = guardado.split('|');
      if (partes.length != 2) {
        await borrar();
        return null;
      }
      final intentos = int.tryParse(partes[0]);
      if (intentos == null || intentos >= 5) {
        await borrar();
        return null;
      }
      bool correcto;
      try {
        correcto = BCrypt.checkpw(codigo, partes[1]);
      } catch (_) {
        await borrar();
        return null;
      }
      if (!correcto) {
        if (intentos + 1 >= 5) {
          await borrar();
        } else {
          await txn.update(
            'user_app',
            {'codigo_verificacion': '${intentos + 1}|${partes[1]}'},
            where: 'id = ?',
            whereArgs: [usuarioId],
          );
        }
        return null;
      }
      await borrar();
      return row['role_id'] as int;
    });
    if (roleId != null) _usuarioActualId = usuarioId;
    return roleId;
  }

  // =========================================================

  // =========================================================

  //

  //                  CRUD PRODUCTOS

  //

  // =========================================================

  // =========================================================

  // =========================================================

  // CREAR PRODUCTO

  // =========================================================

  static Future<int> crearProducto({
    required String nombre,

    required String descripcion,

    required double precio,

    required int stock,

    String? imagen,
  }) async {
    if (usaBackend) {
      return AppBackend.integer('crearProducto', {
        'nombre': nombre,
        'descripcion': descripcion,
        'precio': precio,
        'stock': stock,
        'imagen': imagen,
      });
    }

    final database = await db();

    final datos = {
      'nombre': nombre,
      'descripcion': descripcion,
      'precio': precio,
      'stock': stock,
      'imagen': imagen,
    };

    return await database.insert('producto', datos);
  }

  // =========================================================

  // OBTENER PRODUCTOS

  // =========================================================

  static Future<List<Map<String, dynamic>>> obtenerProductos() async {
    if (usaBackend) return AppBackend.rows('obtenerProductos');

    final database = await db();

    return await database.query('producto', orderBy: 'id DESC');
  }

  static Future<List<Map<String, dynamic>>>
  obtenerProductosMasVendidos() async {
    if (usaBackend) return AppBackend.rows('obtenerProductosMasVendidos');

    final database = await db();
    return database.rawQuery('''
      SELECT producto.*, SUM(detalle_pedido.cantidad) AS unidades_vendidas
      FROM producto
      INNER JOIN detalle_pedido ON detalle_pedido.producto_id = producto.id
      GROUP BY producto.id
      ORDER BY unidades_vendidas DESC, producto.id DESC
      LIMIT 3
    ''');
  }

  // =========================================================

  // OBTENER PRODUCTO POR ID

  // =========================================================

  static Future<Map<String, dynamic>?> obtenerProductoPorId(int id) async {
    if (usaBackend) return AppBackend.row('obtenerProductoPorId', {'id': id});

    final database = await db();

    final resultado = await database.query(
      'producto',
      where: 'id = ?',
      whereArgs: [id],
      limit: 1,
    );

    if (resultado.isEmpty) {
      return null;
    }

    return resultado.first;
  }

  // =========================================================

  // ACTUALIZAR PRODUCTO

  // =========================================================

  static Future<int> actualizarProducto({
    required int id,

    required String nombre,

    required String descripcion,

    required double precio,

    required int stock,

    String? imagen,
  }) async {
    if (usaBackend) {
      return AppBackend.integer('actualizarProducto', {
        'id': id,
        'nombre': nombre,
        'descripcion': descripcion,
        'precio': precio,
        'stock': stock,
        'imagen': imagen,
      });
    }

    final database = await db();

    final datos = {
      'nombre': nombre,
      'descripcion': descripcion,
      'precio': precio,
      'stock': stock,
      'imagen': imagen,
    };

    return await database.update(
      'producto',
      datos,
      where: 'id = ?',
      whereArgs: [id],
    );
  }

  // =========================================================

  // ELIMINAR PRODUCTO

  // =========================================================

  static Future<int> eliminarProducto(int id) async {
    if (usaBackend) return AppBackend.integer('eliminarProducto', {'id': id});

    final database = await db();

    return await database.delete('producto', where: 'id = ?', whereArgs: [id]);
  }

  // =========================================================

  // =========================================================

  //

  //                  CARRITO

  //

  // =========================================================

  // =========================================================

  // =========================================================

  // AGREGAR AL CARRITO

  // =========================================================

  static Future<void> agregarAlCarrito({
    required int productoId,
    required int cantidad,
  }) async {
    if (usaBackend) {
      return AppBackend.action('agregarAlCarrito', {
        'productoId': productoId,
        'cantidad': cantidad,
      });
    }

    if (_usuarioActualId == null) {
      throw Exception('No hay una sesión iniciada');
    }

    if (cantidad <= 0) {
      throw Exception('La cantidad debe ser mayor a 0');
    }

    final database = await db();

    final productoResultado = await database.query(
      'producto',
      where: 'id = ?',
      whereArgs: [productoId],
      limit: 1,
    );

    if (productoResultado.isEmpty) {
      throw Exception('El producto ya no existe');
    }

    final producto = productoResultado.first;

    final int stock = producto['stock'] as int;

    final carritoResultado = await database.query(
      'carrito',

      where: 'usuario_id = ? AND producto_id = ?',

      whereArgs: [_usuarioActualId, productoId],

      limit: 1,
    );

    int cantidadActual = 0;

    if (carritoResultado.isNotEmpty) {
      cantidadActual = carritoResultado.first['cantidad'] as int;
    }

    final nuevaCantidad = cantidadActual + cantidad;

    if (nuevaCantidad > stock) {
      throw Exception(
        'Stock insuficiente. '
        'Solo hay $stock unidades disponibles.',
      );
    }

    if (carritoResultado.isNotEmpty) {
      await database.update(
        'carrito',

        {'cantidad': nuevaCantidad},

        where: 'id = ?',

        whereArgs: [carritoResultado.first['id']],
      );
    } else {
      await database.insert('carrito', {
        'usuario_id': _usuarioActualId,

        'producto_id': productoId,

        'cantidad': cantidad,
      });
    }
  }

  // =========================================================

  // OBTENER CARRITO

  // =========================================================

  static Future<List<Map<String, dynamic>>> obtenerCarrito() async {
    if (usaBackend) return AppBackend.rows('obtenerCarrito');

    if (_usuarioActualId == null) {
      return [];
    }

    final database = await db();

    return await database.rawQuery(
      """

      SELECT

        carrito.id AS carrito_id,



        carrito.producto_id,



        carrito.cantidad,



        producto.nombre,



        producto.descripcion,



        producto.precio,



        producto.stock,



        producto.imagen,



        (

          producto.precio *

          carrito.cantidad

        ) AS subtotal



      FROM carrito



      INNER JOIN producto

        ON carrito.producto_id =

          producto.id



      WHERE carrito.usuario_id = ?



      ORDER BY carrito.id DESC

      """,

      [_usuarioActualId],
    );
  }

  // =========================================================

  // ACTUALIZAR CANTIDAD DEL CARRITO

  // =========================================================

  static Future<void> actualizarCantidadCarrito({
    required int carritoId,
    required int nuevaCantidad,
  }) async {
    if (usaBackend) {
      return AppBackend.action('actualizarCantidadCarrito', {
        'carritoId': carritoId,
        'nuevaCantidad': nuevaCantidad,
      });
    }

    if (_usuarioActualId == null) {
      throw Exception('No hay una sesión iniciada');
    }

    final database = await db();

    if (nuevaCantidad <= 0) {
      await eliminarProductoDelCarrito(carritoId);

      return;
    }

    final resultado = await database.rawQuery(
      """

      SELECT

        carrito.producto_id,

        producto.stock



      FROM carrito



      INNER JOIN producto

        ON carrito.producto_id =

          producto.id



      WHERE carrito.id = ?

        AND carrito.usuario_id = ?



      LIMIT 1

      """,

      [carritoId, _usuarioActualId],
    );

    if (resultado.isEmpty) {
      throw Exception('Producto no encontrado en el carrito');
    }

    final int stock = resultado.first['stock'] as int;

    if (nuevaCantidad > stock) {
      throw Exception(
        'Stock insuficiente. '
        'Solo hay $stock disponibles.',
      );
    }

    await database.update(
      'carrito',

      {'cantidad': nuevaCantidad},

      where: 'id = ? AND usuario_id = ?',

      whereArgs: [carritoId, _usuarioActualId],
    );
  }

  // =========================================================

  // ELIMINAR PRODUCTO DEL CARRITO

  // =========================================================

  static Future<int> eliminarProductoDelCarrito(int carritoId) async {
    if (usaBackend) {
      return AppBackend.integer('eliminarProductoDelCarrito', {
        'carritoId': carritoId,
      });
    }

    if (_usuarioActualId == null) {
      return 0;
    }

    final database = await db();

    return await database.delete(
      'carrito',

      where: 'id = ? AND usuario_id = ?',

      whereArgs: [carritoId, _usuarioActualId],
    );
  }

  // =========================================================

  // VACIAR CARRITO

  // =========================================================

  static Future<void> vaciarCarrito() async {
    if (usaBackend) return AppBackend.action('vaciarCarrito');

    if (_usuarioActualId == null) {
      return;
    }

    final database = await db();

    await database.delete(
      'carrito',
      where: 'usuario_id = ?',
      whereArgs: [_usuarioActualId],
    );
  }

  // =========================================================

  // =========================================================

  //

  //                  PEDIDOS

  //

  // =========================================================

  // =========================================================

  // =========================================================

  // CREAR PEDIDO DESDE EL CARRITO

  //

  // RECIBE:

  // - Ubicación detectada al comprar

  // - Método de pago

  //

  // TODO SE REALIZA EN UNA TRANSACCIÓN

  // =========================================================

  static String firmaCarrito(List<Map<String, dynamic>> items) {
    final parts =
        items
            .map(
              (item) =>
                  '${item['producto_id']}:${item['cantidad']}:${((item['precio'] as num).toDouble() * 100).round()}',
            )
            .toList()
          ..sort();
    return parts.join('|');
  }

  static int totalCarritoCentavos(List<Map<String, dynamic>> items) {
    return items.fold<int>(
      0,
      (total, item) =>
          total +
          ((item['precio'] as num).toDouble() * 100).round() *
              (item['cantidad'] as int),
    );
  }

  static String montoPaypal(int centavos) =>
      '${centavos ~/ 100}.${(centavos % 100).toString().padLeft(2, '0')}';

  static Future<int?> pedidoPorOrdenPaypal(String orderId) async {
    if (usaBackend) {
      return await AppBackend.rpc('pedidoPorOrdenPaypal', {'orderId': orderId})
          as int?;
    }

    final rows = await (await db()).query(
      'pedido',
      columns: ['id'],
      where: 'usuario_id = ? AND paypal_order_id = ?',
      whereArgs: [_usuarioActualId, orderId],
    );
    return rows.isEmpty ? null : rows.first['id'] as int;
  }

  static Future<List<Map<String, dynamic>>> validarCarritoParaPago() async {
    final items = await obtenerCarrito();
    if (items.isEmpty) throw Exception('Tu carrito está vacío');
    for (final item in items) {
      final cantidad = item['cantidad'] as int;
      final precio = (item['precio'] as num).toDouble();
      if (cantidad <= 0 || cantidad > (item['stock'] as int)) {
        throw Exception('Stock insuficiente para ${item['nombre']}');
      }
      if (!precio.isFinite || precio < 0) throw Exception('Precio inválido');
    }
    return items;
  }

  static Future<int> crearPedidoDesdeCarrito({
    required PaypalPayment pagoPaypal,
    required String firmaCarritoEsperada,
    required double latitud,
    required double longitud,
    String? calle,
    String? numeroExterior,
    String? numeroInterior,
    String? colonia,
    String? codigoPostal,
    String? ciudad,
    String? estado,
  }) async {
    if (usaBackend) {
      return AppBackend.integer('crearPedidoDesdeCarrito', {
        'orderId': pagoPaypal.orderId,
        'captureId': pagoPaypal.captureId,
        'firmaCarritoEsperada': firmaCarritoEsperada,
        'latitud': latitud,
        'longitud': longitud,
        'calle': calle,
        'numeroExterior': numeroExterior,
        'numeroInterior': numeroInterior,
        'colonia': colonia,
        'codigoPostal': codigoPostal,
        'ciudad': ciudad,
        'estado': estado,
      });
    }

    // =======================================================

    // VALIDAR SESIÓN

    // =======================================================

    if (_usuarioActualId == null) {
      throw Exception('No hay una sesión iniciada');
    }

    if (!latitud.isFinite ||
        !longitud.isFinite ||
        latitud < -90 ||
        latitud > 90 ||
        longitud < -180 ||
        longitud > 180) {
      throw Exception(
        'No fue posible obtener una ubicación válida. Intenta nuevamente.',
      );
    }
    final database = await db();

    return await database.transaction((txn) async {
      final existing = await txn.query(
        'pedido',
        where: 'paypal_order_id = ? OR paypal_capture_id = ?',
        whereArgs: [pagoPaypal.orderId, pagoPaypal.captureId],
      );
      if (existing.isNotEmpty) {
        if (existing.first['usuario_id'] != _usuarioActualId) {
          throw Exception('Pago ya registrado');
        }
        return existing.first['id'] as int;
      }
      // ===================================================

      // Obtener productos del carrito.

      final carrito = await txn.rawQuery(
        """

          SELECT

            carrito.producto_id,



            carrito.cantidad,



            producto.nombre,



            producto.precio,



            producto.stock



          FROM carrito



          INNER JOIN producto

            ON carrito.producto_id =

              producto.id



          WHERE carrito.usuario_id = ?

          """,

        [_usuarioActualId],
      );

      if (carrito.isEmpty) {
        throw Exception('El carrito está vacío');
      }

      int totalCentavos = 0;

      // ===================================================

      // 3. VALIDAR STOCK DE TODOS LOS PRODUCTOS

      // ===================================================

      for (final item in carrito) {
        final String nombre = item['nombre'].toString();

        final int cantidad = item['cantidad'] as int;

        final int stock = item['stock'] as int;

        final double precio = (item['precio'] as num).toDouble();

        if (!precio.isFinite || precio < 0) {
          throw Exception('Precio inválido para $nombre');
        }

        if (cantidad <= 0) {
          throw Exception('Cantidad inválida para $nombre');
        }

        if (cantidad > stock) {
          throw Exception(
            'Stock insuficiente para '
            '$nombre. '
            'Disponibles: $stock',
          );
        }

        totalCentavos += (precio * 100).round() * cantidad;
      }

      if (pagoPaypal.amount != montoPaypal(totalCentavos) ||
          pagoPaypal.currency != PaypalService.currency ||
          firmaCarrito(carrito) != firmaCarritoEsperada) {
        throw Exception(
          'El carrito cambió después del pago. Conserva tu comprobante y contacta al administrador.',
        );
      }

      // ===================================================

      // 4. CREAR PEDIDO

      // ===================================================

      //

      // La ubicación queda copiada directamente en el pedido.
      final pedidoId = await txn.insert('pedido', {
        'usuario_id': _usuarioActualId,
        'total': totalCentavos / 100,
        'estado': 'Pendiente',
        'direccion_calle': calle,
        'direccion_numero_exterior': numeroExterior,
        'direccion_numero_interior': numeroInterior,
        'direccion_colonia': colonia,
        'direccion_codigo_postal': codigoPostal,
        'direccion_ciudad': ciudad,
        'direccion_estado': estado,
        'direccion_latitud': latitud,
        'direccion_longitud': longitud,
        // -----------------------------------------------
        // MÉTODO DE PAGO

        // -----------------------------------------------
        'metodo_pago': 'PayPal',
        'paypal_order_id': pagoPaypal.orderId,
        'paypal_capture_id': pagoPaypal.captureId,
        'estado_pago': 'COMPLETED',
      });

      // ===================================================

      // 5. CREAR DETALLE DE PEDIDO

      //    Y RESTAR STOCK

      // ===================================================

      for (final item in carrito) {
        final int productoId = item['producto_id'] as int;

        final String nombre = item['nombre'].toString();

        final int cantidad = item['cantidad'] as int;

        final double precio =
            ((item['precio'] as num).toDouble() * 100).round() / 100;

        final double subtotal = (precio * 100).round() * cantidad / 100;

        // ===============================================

        // GUARDAR DETALLE

        // ===============================================

        await txn.insert('detalle_pedido', {
          'pedido_id': pedidoId,

          'producto_id': productoId,

          'nombre_producto': nombre,

          'cantidad': cantidad,

          'precio_unitario': precio,

          'subtotal': subtotal,
        });

        // ===============================================

        // RESTAR STOCK

        // ===============================================

        //

        // WHERE stock >= cantidad evita que el stock

        // pueda terminar en números negativos.

        // ===============================================

        final filasActualizadas = await txn.rawUpdate(
          """

            UPDATE producto



            SET stock =

                stock - ?



            WHERE id = ?

              AND stock >= ?

            """,

          [cantidad, productoId, cantidad],
        );

        // Si no actualizó ninguna fila significa

        // que el stock cambió entre la validación

        // anterior y este momento.

        if (filasActualizadas == 0) {
          throw Exception(
            'El stock de $nombre cambió. '
            'Actualiza tu carrito.',
          );
        }
      }

      // ===================================================

      // 6. VACIAR CARRITO

      // ===================================================

      await txn.delete(
        'carrito',
        where: 'usuario_id = ?',
        whereArgs: [_usuarioActualId],
      );

      // ===================================================

      // 7. DEVOLVER ID DEL PEDIDO

      // ===================================================

      return pedidoId;
    });
  }

  // =========================================================

  // OBTENER PEDIDOS DEL USUARIO

  // =========================================================

  static Future<List<Map<String, dynamic>>> obtenerPedidos() async {
    if (usaBackend) return AppBackend.rows('obtenerPedidos');

    if (_usuarioActualId == null) {
      return [];
    }

    final database = await db();

    return await database.query(
      'pedido',
      where: 'usuario_id = ?',
      whereArgs: [_usuarioActualId],
      orderBy: 'id DESC',
    );
  }

  // =========================================================

  // OBTENER DETALLE DE PEDIDO

  // =========================================================

  static Future<List<Map<String, dynamic>>> obtenerDetallePedido(
    int pedidoId,
  ) async {
    if (usaBackend) {
      return AppBackend.rows('obtenerDetallePedido', {'pedidoId': pedidoId});
    }

    if (_usuarioActualId == null) {
      return [];
    }

    final database = await db();

    return await database.rawQuery(
      """

      SELECT

        detalle_pedido.id,



        detalle_pedido.nombre_producto,



        detalle_pedido.cantidad,



        detalle_pedido.precio_unitario,



        detalle_pedido.subtotal



      FROM detalle_pedido



      INNER JOIN pedido

        ON detalle_pedido.pedido_id =

          pedido.id



      WHERE detalle_pedido.pedido_id = ?

        AND pedido.usuario_id = ?



      ORDER BY detalle_pedido.id ASC

      """,

      [pedidoId, _usuarioActualId],
    );
  }

  // =========================================================
  // =========================================================
  //
  //               PEDIDOS - ADMINISTRADOR
  //
  // =========================================================
  // =========================================================

  // =========================================================
  // VALIDAR QUE LA SESIÓN ACTUAL SEA ADMINISTRADOR
  // =========================================================

  static Future<bool> _esAdministradorActual(Database database) async {
    if (_usuarioActualId == null) {
      return false;
    }

    final resultado = await database.query(
      'user_app',
      columns: ['id'],
      where: 'id = ? AND role_id = 1',
      whereArgs: [_usuarioActualId],
      limit: 1,
    );

    return resultado.isNotEmpty;
  }

  // =========================================================
  // OBTENER TODOS LOS PEDIDOS PARA EL ADMINISTRADOR
  // =========================================================

  static Future<List<Map<String, dynamic>>> obtenerTodosPedidosAdmin() async {
    if (usaBackend) return AppBackend.rows('obtenerTodosPedidosAdmin');

    final database = await db();

    if (!await _esAdministradorActual(database)) {
      throw Exception('No tienes permisos de administrador');
    }

    return await database.rawQuery("""
      SELECT
        pedido.*,
        user_app.nombre AS nombre_usuario,
        user_app.correo AS correo_usuario

      FROM pedido

      INNER JOIN user_app
        ON pedido.usuario_id = user_app.id

      ORDER BY
        CASE pedido.estado
          WHEN 'Pendiente' THEN 0
          WHEN 'Atendido' THEN 1
          ELSE 2
        END,
        pedido.id DESC
    """);
  }

  static Future<Map<String, dynamic>> obtenerResumenRendimientoAdmin() async {
    if (usaBackend) {
      return (await AppBackend.row('obtenerResumenRendimientoAdmin'))!;
    }

    final database = await db();
    if (!await _esAdministradorActual(database)) {
      throw Exception('No tienes permisos de administrador');
    }
    final resumen = await database.rawQuery('''
      SELECT
        COUNT(*) AS pedidos,
        COALESCE(SUM(total), 0) AS ingresos,
        COALESCE(SUM(CASE WHEN estado = 'Pendiente' THEN 1 ELSE 0 END), 0) AS pendientes,
        COALESCE(SUM(CASE WHEN estado = 'Atendido' THEN 1 ELSE 0 END), 0) AS atendidos
      FROM pedido
    ''');
    return resumen.first;
  }

  static Future<List<Map<String, dynamic>>>
  obtenerActividadRecienteAdmin() async {
    if (usaBackend) return AppBackend.rows('obtenerActividadRecienteAdmin');

    final database = await db();
    if (!await _esAdministradorActual(database)) {
      throw Exception('No tienes permisos de administrador');
    }
    return database.query(
      'pedido',
      columns: ['id', 'total', 'estado', 'createdAT'],
      orderBy: 'id DESC',
      limit: 5,
    );
  }

  // =========================================================
  // OBTENER DETALLE DE CUALQUIER PEDIDO PARA ADMIN
  // =========================================================

  static Future<List<Map<String, dynamic>>> obtenerDetallePedidoAdmin(
    int pedidoId,
  ) async {
    if (usaBackend) {
      return AppBackend.rows('obtenerDetallePedidoAdmin', {
        'pedidoId': pedidoId,
      });
    }

    final database = await db();

    if (!await _esAdministradorActual(database)) {
      throw Exception('No tienes permisos de administrador');
    }

    return await database.query(
      'detalle_pedido',
      where: 'pedido_id = ?',
      whereArgs: [pedidoId],
      orderBy: 'id ASC',
    );
  }

  // =========================================================
  // ACTUALIZAR ESTADO DE PEDIDO DESDE EL ADMINISTRADOR
  //
  // Estados permitidos por el momento:
  // - Pendiente
  // - Atendido
  // =========================================================

  static Future<int> actualizarEstadoPedidoAdmin({
    required int pedidoId,
    required String nuevoEstado,
  }) async {
    if (usaBackend) {
      return AppBackend.integer('actualizarEstadoPedidoAdmin', {
        'pedidoId': pedidoId,
        'nuevoEstado': nuevoEstado,
      });
    }

    final database = await db();

    if (!await _esAdministradorActual(database)) {
      throw Exception('No tienes permisos de administrador');
    }

    const estadosPermitidos = <String>{'Pendiente', 'Atendido'};

    if (!estadosPermitidos.contains(nuevoEstado)) {
      throw Exception('Estado de pedido no válido');
    }

    final resultado = await database.update(
      'pedido',
      {'estado': nuevoEstado},
      where: 'id = ?',
      whereArgs: [pedidoId],
    );

    if (resultado == 0) {
      throw Exception('No se encontró el pedido');
    }

    return resultado;
  }

  // =========================================================
  // =========================================================
  //
  //                  MI PERFIL
  //
  // =========================================================
  // =========================================================

  // =========================================================
  // OBTENER PERFIL DEL USUARIO ACTUAL
  // =========================================================

  static Future<Map<String, dynamic>?> obtenerMiPerfil() async {
    if (usaBackend) return AppBackend.request('profile');

    if (_usuarioActualId == null) {
      return null;
    }

    final database = await db();

    final resultado = await database.query(
      'user_app',
      columns: ['id', 'nombre', 'desc', 'correo', 'role_id', 'createdAT'],
      where: 'id = ?',
      whereArgs: [_usuarioActualId],
      limit: 1,
    );

    if (resultado.isEmpty) {
      return null;
    }

    return resultado.first;
  }

  // =========================================================
  // ACTUALIZAR MI PERFIL
  // =========================================================

  static Future<int> actualizarMiPerfil({
    required String nombre,
    required String correo,
    String? descripcion,
  }) async {
    if (usaBackend) {
      return AppBackend.integer('actualizarMiPerfil', {
        'nombre': nombre,
        'correo': correo,
        'descripcion': descripcion,
      });
    }

    if (_usuarioActualId == null) {
      throw Exception('No hay una sesión iniciada');
    }

    final nombreLimpio = nombre.trim();
    final correoLimpio = correo.trim();
    final descripcionLimpia = descripcion?.trim() ?? '';

    if (nombreLimpio.length < 3 || nombreLimpio.length > 30) {
      throw Exception('El nombre debe tener entre 3 y 30 caracteres');
    }

    final correoValido = RegExp(r'^[^\s@]+@[^\s@]+\.[^\s@]+$')
        .hasMatch(correoLimpio);

    if (!correoValido) {
      throw Exception('Ingresa un correo válido');
    }

    if (descripcionLimpia.length > 150) {
      throw Exception('La descripción no puede superar 150 caracteres');
    }

    final database = await db();

    final correoExistente = await database.rawQuery(
      """
      SELECT id
      FROM user_app
      WHERE LOWER(correo) = LOWER(?)
        AND id != ?
      LIMIT 1
      """,
      [correoLimpio, _usuarioActualId],
    );

    if (correoExistente.isNotEmpty) {
      throw Exception('Ese correo ya está registrado en otra cuenta');
    }

    final resultado = await database.update(
      'user_app',
      {
        'nombre': nombreLimpio,
        'correo': correoLimpio,
        'desc': descripcionLimpia.isEmpty ? null : descripcionLimpia,
      },
      where: 'id = ?',
      whereArgs: [_usuarioActualId],
    );

    if (resultado == 0) {
      throw Exception('No se pudo actualizar el perfil');
    }

    return resultado;
  }

  // =========================================================
  // CAMBIAR CONTRASEÑA DEL USUARIO ACTUAL
  // =========================================================

  static Future<int> cambiarMiPassword({
    required String passwordActual,
    required String nuevaPassword,
  }) async {
    if (usaBackend) {
      return AppBackend.integer('cambiarMiPassword', {
        'passwordActual': passwordActual,
        'nuevaPassword': nuevaPassword,
      });
    }

    if (_usuarioActualId == null) {
      throw Exception('No hay una sesión iniciada');
    }

    if (passwordActual.isEmpty) {
      throw Exception('Escribe tu contraseña actual');
    }

    if (nuevaPassword.length < 8) {
      throw Exception('La nueva contraseña debe tener al menos 8 caracteres');
    }

    if (!RegExp(r'[A-Z]').hasMatch(nuevaPassword)) {
      throw Exception('La nueva contraseña debe incluir una mayúscula');
    }

    if (!RegExp(r'[a-z]').hasMatch(nuevaPassword)) {
      throw Exception('La nueva contraseña debe incluir una minúscula');
    }

    if (!RegExp(r'[0-9]').hasMatch(nuevaPassword)) {
      throw Exception('La nueva contraseña debe incluir un número');
    }

    final database = await db();

    final resultadoUsuario = await database.query(
      'user_app',
      columns: ['pass'],
      where: 'id = ?',
      whereArgs: [_usuarioActualId],
      limit: 1,
    );

    if (resultadoUsuario.isEmpty) {
      throw Exception('Usuario no encontrado');
    }

    final hashActual = resultadoUsuario.first['pass'].toString();

    if (!BCrypt.checkpw(passwordActual, hashActual)) {
      throw Exception('La contraseña actual es incorrecta');
    }

    if (BCrypt.checkpw(nuevaPassword, hashActual)) {
      throw Exception('La nueva contraseña debe ser diferente a la actual');
    }

    final nuevoHash = hashearPassword(nuevaPassword);

    final resultado = await database.update(
      'user_app',
      {'pass': nuevoHash},
      where: 'id = ?',
      whereArgs: [_usuarioActualId],
    );

    if (resultado == 0) {
      throw Exception('No se pudo cambiar la contraseña');
    }

    return resultado;
  }

  // =========================================================

  // BUSCAR USUARIO POR CORREO

  // =========================================================

  static Future<Map<String, dynamic>?> obtenerUsuarioPorCorreo(
    String correo,
  ) async {
    if (usaBackend) throw StateError('La recuperaci?n se solicita al servidor');

    final database = await db();

    final resultado = await database.query(
      'user_app',
      where: 'correo = ?',
      whereArgs: [correo.trim()],
      limit: 1,
    );

    if (resultado.isEmpty) {
      return null;
    }

    return resultado.first;
  }

  // =========================================================

  // ACTUALIZAR CONTRASEÑA POR CORREO

  // =========================================================

  static Future<int> actualizarPasswordPorCorreo({
    required String correo,
    required String nuevaPassword,
  }) async {
    if (usaBackend) {
      throw StateError('El cambio requiere verificar el c?digo del servidor');
    }

    final database = await db();

    final passwordHash = hashearPassword(nuevaPassword);

    return await database.update(
      'user_app',
      {'pass': passwordHash},
      where: 'correo = ?',
      whereArgs: [correo.trim()],
    );
  }

  // =========================================================

  // CONTRASEÑAS

  // =========================================================

  static String hashearPassword(String password) {
    return BCrypt.hashpw(password, BCrypt.gensalt());
  }

  static bool verificarPassword({
    required String password,
    required String hash,
  }) {
    return BCrypt.checkpw(password, hash);
  }
}
