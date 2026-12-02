import '../widgets/responsive_body.dart';

import 'dart:async';

import 'package:flutter/material.dart';

import '../models/servicio_gestopago_model.dart';
import '../services/gestopago_repository.dart';
import '../services/gestopago_service.dart';
import '../services/gestopago_logo_service.dart';
import '../widgets/servicio_logo.dart';
import '../sqlhelper.dart';
import 'detalle_servicio_page.dart';

class ServiciosPage extends StatefulWidget {
  final GestopagoRepository? repository;
  final GestopagoService? service;
  final int? userId;
  final int? categoriaInicial;
  final GestopagoLogoService? logoService;
  const ServiciosPage({
    super.key,
    this.repository,
    this.service,
    this.userId,
    this.categoriaInicial,
    this.logoService,
  });
  @override
  State<ServiciosPage> createState() => _ServiciosPageState();
}

class _ServiciosPageState extends State<ServiciosPage> {
  late final GestopagoService _service;
  GestopagoRepository? _repository;
  GestopagoLogoService? _logos;
  int? _userId;
  final _search = TextEditingController();
  Timer? _debounce;
  List<ServicioGestopago> _products = [];
  List<ServicioGestopago> _categoryTiles = [];
  List<Map<String, Object?>> _providers = [];
  int? _category;
  int? _provider;
  bool _loading = true, _syncing = false, _paging = false, _hasMore = false;
  int _generation = 0;
  int _logoRevision = 0;
  String? _message;
  bool _error = false;

  @override
  void initState() {
    super.initState();
    _service = widget.service ?? GestopagoService();
    _category = widget.categoriaInicial;
    _initialize();
  }

  @override
  void dispose() {
    _debounce?.cancel();
    _search.dispose();
    if (widget.service == null) _service.dispose();
    super.dispose();
  }

  bool get _sessionValid =>
      widget.userId != null || SQLHelper.usuarioActualId == _userId;
  bool get _showCategories => widget.categoriaInicial == null;
  Future<void> _initialize() async {
    _userId = widget.userId ?? SQLHelper.usuarioActualId;
    if (_userId == null) {
      setState(() {
        _loading = false;
        _message = 'Inicia sesión para consultar Servicios.';
        _error = true;
      });
      return;
    }
    try {
      _repository = widget.repository ?? await SQLHelper.repositorioServicios();
      _logos =
          widget.logoService ??
          GestopagoLogoService(repository: _repository!, service: _service);
      await _filters();
      await _load();
      if (!mounted) return;
      final state = await _repository!.estadoSync();
      if (!mounted) return;
      if (state != null &&
          (state['desactualizado'] == 1 || state['completo'] == 0)) {
        setState(
          () => _message = 'Mostrando datos guardados. La actualización del proveedor la administra el servidor.',
        );
      }
      if (await _repository!.necesitaActualizar()) {
        if (mounted) await _synchronize();
      }
    } catch (_) {
      if (mounted) {
        setState(() {
          _loading = false;
          _error = true;
          _message = 'No se pudo cargar el catálogo local.';
        });
      }
    }
  }

  Future<void> _filters() async {
    if (_showCategories) {
      final tiles = await _repository!.representantesCategorias();
      if (mounted) setState(() => _categoryTiles = tiles);
      return;
    }
    final providers = await _repository!.proveedores(categoria: _category);
    if (_provider != null &&
        !providers.any((p) => p['idServicio'] == _provider)) {
      _provider = null;
    }
    if (mounted) {
      setState(() {
        _providers = providers;
      });
    }
  }

  Future<void> _load({bool more = false}) async {
    if (_repository == null || (more && _paging)) return;
    if (_showCategories) {
      if (mounted) setState(() => _loading = false);
      return;
    }
    final generation = more ? _generation : ++_generation;
    if (more) setState(() => _paging = true);
    try {
      final products = await _repository!.consultar(
        categoria: _category,
        proveedor: _provider,
        busqueda: _search.text,
        offset: more ? _products.length : 0,
      );
      if (!mounted || generation != _generation) return;
      setState(() {
        _products = more ? [..._products, ...products] : products;
        _hasMore = products.length == 50;
        _loading = false;
      });
    } catch (_) {
      if (mounted) {
        setState(() {
          _loading = false;
          _error = true;
          _message = 'No se pudieron consultar los servicios guardados.';
        });
      }
    } finally {
      if (mounted && more) setState(() => _paging = false);
    }
  }

  Future<void> _openCategory(ServicioGestopago representative) async {
    if (!_sessionValid) return;
    await Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) => ServiciosPage(
          repository: _repository,
          service: _service,
          userId: widget.userId,
          categoriaInicial: representative.idCatTipoServicio,
          logoService: _logos,
        ),
      ),
    );
    if (!mounted || !_sessionValid) return;
    await _filters();
    await _load();
  }

  Widget _buildCategories(BuildContext context) {
    final term = _search.text.trim().toLowerCase();
    final tiles = _categoryTiles
        .where((item) => item.categoria.toLowerCase().contains(term))
        .toList();
    return Column(
      children: [
        if (_syncing) const LinearProgressIndicator(),
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 16, 16, 8),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                'Elige una categoría',
                style: Theme.of(context).textTheme.titleLarge,
              ),
              const SizedBox(height: 12),
              TextField(
                controller: _search,
                decoration: const InputDecoration(
                  labelText: 'Buscar categoría',
                  prefixIcon: Icon(Icons.search),
                  border: OutlineInputBorder(),
                ),
                onChanged: (_) => setState(() {}),
              ),
              if (_message != null)
                Padding(
                  padding: const EdgeInsets.only(top: 12),
                  child: Row(
                    children: [
                      Icon(
                        _error
                            ? Icons.info_outline
                            : Icons.check_circle_outline,
                        size: 20,
                      ),
                      const SizedBox(width: 8),
                      Expanded(child: Text(_message!)),
                    ],
                  ),
                ),
            ],
          ),
        ),
        Expanded(
          child: _loading
              ? const Center(child: CircularProgressIndicator())
              : tiles.isEmpty
              ? Center(
                  child: Padding(
                    padding: const EdgeInsets.all(24),
                    child: Text(
                      term.isEmpty
                          ? 'No hay categorías guardadas. Pulsa actualizar para consultar el catálogo del servidor.'
                          : 'No hay categorías que coincidan con la búsqueda.',
                      textAlign: TextAlign.center,
                    ),
                  ),
                )
              : LayoutBuilder(
                  builder: (context, constraints) {
                    final columns = constraints.maxWidth >= 1000
                        ? 6
                        : constraints.maxWidth >= 700
                        ? 4
                        : 3;
                    final columnWidth =
                        (constraints.maxWidth - 32 - (columns - 1) * 10) /
                        columns;
                    final imageSize = (columnWidth - 16).clamp(32.0, 64.0);
                    final rowHeight =
                        imageSize +
                        36 +
                        MediaQuery.textScalerOf(context).scale(13) * 1.4 * 3;
                    return GridView.builder(
                      padding: const EdgeInsets.all(16),
                      itemCount: tiles.length,
                      gridDelegate: SliverGridDelegateWithFixedCrossAxisCount(
                        crossAxisCount: columns,
                        crossAxisSpacing: 10,
                        mainAxisSpacing: 10,
                        mainAxisExtent: rowHeight,
                      ),
                      itemBuilder: (context, index) {
                        final item = tiles[index];
                        return Card(
                          key: ValueKey('categoria:${item.idCatTipoServicio}'),
                          margin: EdgeInsets.zero,
                          clipBehavior: Clip.antiAlias,
                          shape: RoundedRectangleBorder(
                            borderRadius: BorderRadius.circular(16),
                          ),
                          child: InkWell(
                            onTap: () => _openCategory(item),
                            child: Tooltip(
                              message: item.categoria,
                              child: Padding(
                                padding: const EdgeInsets.all(8),
                                child: Column(
                                  mainAxisAlignment: MainAxisAlignment.start,
                                  children: [
                                    ServicioLogo(
                                      key: ValueKey(
                                        'categoria-logo:${item.idCatTipoServicio}:$_logoRevision',
                                      ),
                                      idServicio: item.idServicio,
                                      nombre: item.servicio,
                                      logos: _logos,
                                      userId: _userId,
                                      size: imageSize,
                                    ),
                                    const SizedBox(height: 12),
                                    Expanded(
                                      child: Center(
                                        child: Text(
                                          item.categoria,
                                          maxLines: 3,
                                          overflow: TextOverflow.ellipsis,
                                          textAlign: TextAlign.center,
                                          style: Theme.of(context)
                                              .textTheme
                                              .labelLarge
                                              ?.copyWith(
                                                fontSize: 13,
                                                height: 1.25,
                                              ),
                                        ),
                                      ),
                                    ),
                                  ],
                                ),
                              ),
                            ),
                          ),
                        );
                      },
                    );
                  },
                ),
        ),
      ],
    );
  }

  Future<void> _synchronize() async {
    if (_syncing || _repository == null || _userId == null || !_sessionValid) {
      return;
    }
    setState(() {
      _syncing = true;
      _message = null;
      _error = false;
    });
    try {
      final catalog = await _service.obtenerCatalogo(_userId!);
      if (!mounted || !_sessionValid) return;
      await _repository!.sincronizar(catalog);
      await _filters();
      await _load();
      if (!mounted) return;
      setState(() {
        _error = catalog.desactualizado || !catalog.completo;
        _message = catalog.productos.isEmpty
            ? 'El catálogo está vacío. Se conservaron los datos locales.'
            : catalog.desactualizado
            ? 'Mostrando el catálogo guardado del servidor. El proveedor se actualiza por separado.'
            : !catalog.completo
            ? 'Se actualizaron los registros válidos. Se conservaron los servicios de la sincronización anterior.'
            : 'Catálogo sincronizado desde el servidor.';
      });
    } on GestopagoException catch (error) {
      if (mounted) {
        setState(() {
          _error = true;
          _message = error.mensaje;
        });
      }
    } catch (_) {
      if (mounted) {
        setState(() {
          _error = true;
          _message = 'No se pudo guardar la actualización. Se conserva el catálogo anterior.';
        });
      }
    } finally {
      if (mounted) {
        setState(() {
          _syncing = false;
          _logoRevision++;
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) => Scaffold(
    appBar: AppBar(
      title: Text(
        _showCategories
            ? 'Servicios'
            : ServicioGestopago.categorias[_category] ?? 'Categoría $_category',
      ),
      actions: [
        IconButton(
          onPressed: _syncing || _repository == null ? null : _synchronize,
          tooltip: 'Actualizar catálogo',
          icon: const Icon(Icons.refresh),
        ),
      ],
    ),
    body: ResponsiveBody(
      maxWidth: 1200,
      child: _showCategories
          ? _buildCategories(context)
          : Column(
              children: [
                if (_syncing) const LinearProgressIndicator(),
                Padding(
                  padding: const EdgeInsets.fromLTRB(16, 12, 16, 8),
                  child: Column(
                    children: [
                      TextField(
                        controller: _search,
                        decoration: const InputDecoration(
                          labelText: 'Buscar producto o proveedor',
                          prefixIcon: Icon(Icons.search),
                          border: OutlineInputBorder(),
                        ),
                        onChanged: (_) {
                          _debounce?.cancel();
                          _debounce = Timer(
                            const Duration(milliseconds: 300),
                            _load,
                          );
                        },
                      ),
                      const SizedBox(height: 12),
                      Row(
                        children: [
                          Expanded(
                            child: DropdownButtonFormField<int>(
                              key: ValueKey(
                                'provider:$_category:$_provider:${_providers.length}',
                              ),
                              initialValue: _provider,
                              isExpanded: true,
                              decoration: const InputDecoration(
                                labelText: 'Proveedor',
                              ),
                              items: [
                                const DropdownMenuItem<int>(
                                  value: null,
                                  child: Text('Todos'),
                                ),
                                ..._providers.map(
                                  (p) => DropdownMenuItem(
                                    value: p['idServicio'] as int,
                                    child: Text(
                                      p['servicio'] as String,
                                      overflow: TextOverflow.ellipsis,
                                    ),
                                  ),
                                ),
                              ],
                              onChanged: (value) {
                                setState(() => _provider = value);
                                _load();
                              },
                            ),
                          ),
                        ],
                      ),
                      if (_message != null)
                        Padding(
                          padding: const EdgeInsets.only(top: 12),
                          child: Row(
                            children: [
                              Icon(
                                _error
                                    ? Icons.info_outline
                                    : Icons.check_circle_outline,
                                size: 20,
                              ),
                              const SizedBox(width: 8),
                              Expanded(child: Text(_message!)),
                            ],
                          ),
                        ),
                    ],
                  ),
                ),
                Expanded(
                  child: _loading
                      ? const Center(child: CircularProgressIndicator())
                      : _products.isEmpty
                      ? Center(
                          child: Padding(
                            padding: const EdgeInsets.all(24),
                            child: Text(
                              _search.text.isNotEmpty ||
                                      _category != null ||
                                      _provider != null
                                  ? 'No hay servicios que coincidan con los filtros.'
                                  : 'No hay servicios guardados. Pulsa actualizar para cargar el catálogo.',
                              textAlign: TextAlign.center,
                            ),
                          ),
                        )
                      : ListView.builder(
                          itemCount: _products.length + (_hasMore ? 1 : 0),
                          itemBuilder: (context, index) {
                            if (index == _products.length) {
                              return TextButton(
                                onPressed: _paging
                                    ? null
                                    : () => _load(more: true),
                                child: Text(
                                  _paging ? 'Cargando…' : 'Mostrar más',
                                ),
                              );
                            }
                            final product = _products[index];
                            return Card(
                              margin: const EdgeInsets.symmetric(
                                horizontal: 16,
                                vertical: 5,
                              ),
                              child: ListTile(
                                leading: ServicioLogo(
                                  key: ValueKey(
                                    'logo:${product.idProducto}:$_logoRevision',
                                  ),
                                  idServicio: product.idServicio,
                                  nombre: product.servicio,
                                  logos: _logos,
                                  userId: _userId,
                                ),
                                title: Text(product.producto),
                                subtitle: Text(
                                  '${product.servicio}\n${product.etiquetaImporte}: ${product.importeFormateado}',
                                ),
                                isThreeLine: true,
                                trailing: const Icon(Icons.chevron_right),
                                onTap: () => Navigator.push(
                                  context,
                                  MaterialPageRoute(
                                    builder: (_) => DetalleServicioPage(
                                      servicio: product,
                                      logos: _logos,
                                      userId: _userId,
                                    ),
                                  ),
                                ),
                              ),
                            );
                          },
                        ),
                ),
              ],
            ),
    ),
  );
}
