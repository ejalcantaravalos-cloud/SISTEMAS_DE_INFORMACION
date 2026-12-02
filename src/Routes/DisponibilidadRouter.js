'use strict';

const express = require('express');
const router = express.Router();
const auth = require('../Controllers/AuthController');
const controlador = require('../Controllers/DisponibilidadController');

// Este permiso no da acceso al CRUD de platillos.
const acceso = auth.hasRole([
    'Administrador',
    'Jefe de cocina',
    'Cocina'
]);

router.get('/', acceso, controlador.listar);
router.post('/:id', acceso, controlador.cambiar);

module.exports = router;
