'use strict';

const router = require('express').Router();
const auth = require('../Controllers/AuthController');
const controlador = require('../Controllers/IncidenciaController');

const consulta = auth.hasRole(['Administrador', 'Cajero restaurante', 'Mesero', 'Cocina', 'Jefe de cocina']);
const registro = auth.hasRole(['Administrador', 'Cajero restaurante', 'Mesero', 'Jefe de cocina']);
const caja = auth.hasRole(['Administrador', 'Cajero restaurante']);
const cocina = auth.hasRole(['Administrador', 'Cocina', 'Jefe de cocina']);
const entrega = auth.hasRole(['Administrador', 'Mesero']);
const supervisor = auth.hasRole(['Administrador', 'Jefe de cocina']);
const cierre = auth.hasRole(['Administrador', 'Cajero restaurante', 'Jefe de cocina']);
const admin = auth.hasRole('Administrador');

// Avisos de cada panel. No se consultan importes.
router.get('/pendientes/cocina', cocina, controlador.pendientesPanel('cocina'));
router.get('/pendientes/mesero', entrega, controlador.pendientesPanel('mesero'));
router.get('/pendientes/supervision', supervisor, controlador.pendientesPanel('supervision'));

// Bandeja y acciones.
router.get('/', consulta, controlador.listar);
router.get('/:id', consulta, controlador.mostrar);

router.post('/:id/registrar', registro, controlador.registrar);
router.post('/:id/:incidencia/reponer', registro, controlador.reponer);
router.post('/:id/:incidencia/lista', cocina, controlador.lista);
router.post('/:id/:incidencia/entregar', entrega, controlador.entregar);
router.post('/:id/:incidencia/cerrar', cierre, controlador.cerrar);
router.post('/:id/:incidencia/solicitar', caja, controlador.solicitar);

router.post('/:id/solicitud/:solicitud/aprobar', admin, controlador.aprobar);
router.post('/:id/solicitud/:solicitud/rechazar', admin, controlador.rechazar);
router.post('/:id/solicitud/:solicitud/devolver', caja, controlador.devolver);

module.exports = router;
