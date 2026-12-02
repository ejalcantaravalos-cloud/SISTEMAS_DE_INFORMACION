'use strict';

const router = require('express').Router();
const auth = require('../Controllers/AuthController');
const controlador = require('../Controllers/ComidaEventoController');

const consulta = auth.hasRole(['Administrador', 'Jefe de cocina', 'Cocina', 'Mesero', 'Cajero rentas']);
const cocina = auth.hasRole(['Administrador', 'Jefe de cocina', 'Cocina']);
const entrega = auth.hasRole(['Administrador', 'Mesero']);

router.get('/', consulta, controlador.listar);
router.get('/panel', consulta, controlador.panel);
router.post('/:id/enviar', cocina, controlador.enviar);
router.post('/:id/tomar', cocina, controlador.tomar);
router.post('/:id/listo', cocina, controlador.listo);
router.post('/:id/entregar', entrega, controlador.entregar);

module.exports = router;
