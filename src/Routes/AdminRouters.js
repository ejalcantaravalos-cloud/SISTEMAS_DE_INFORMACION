'use strict';

const express = require('express');
const router = express.Router();

const authController = require('../Controllers/AuthController');
const AdminController = require('../Controllers/AdminController');
const ingredienteRouter = require('./IngredienteRouter');
const platilloRouter = require('./PlatilloRouter');
const empaquetadoRouter = require('./EmpaquetadoRouter');
const menuAdminRouter = require('./MenuAdminRouter');


// Cada módulo tiene su propio middleware de autorización:
// Administrador o Jefe de cocina.
router.use('/ingredientes', ingredienteRouter);
router.use('/menu/productos', platilloRouter);
router.use('/menu/empaquetados', empaquetadoRouter);
router.use('/menu/menus', menuAdminRouter);


const soloAdministrador = authController.hasRole('Administrador');

// Proteger exclusivamente /admin/users y todas sus subrutas.
// No aplicar el filtro a todo /admin: ahí también viven otros módulos.
router.use('/users', soloAdministrador);

// GET /admin: panel general, exclusivo del Administrador.
router.get('/', soloAdministrador, AdminController.listUsers);

// GET /admin/users
router.get('/users', AdminController.listUsers);

// Formulario para crear usuario.
router.get('/users/new', (req, res) => {
    return res.render('register', {
        error: null
    });
});

// Formulario para editar usuario.
router.get('/users/edit/:id', AdminController.editForm);

// Guardar cambios del usuario y sus roles.
router.post('/users/update/:id', AdminController.updateUser);

// Eliminar usuario.
router.post('/users/delete/:id', AdminController.deleteUser);

module.exports = router;
