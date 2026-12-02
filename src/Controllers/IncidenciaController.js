'use strict';

const Modelo = require('../models/IncidenciaModel');
const Avisos = require('../utils/Avisos');
const Fecha = require('../utils/FechaRestaurante');

const ruta = '/ordenes/incidencias';
const mensajes = {
    creada: 'Incidencia registrada correctamente.',
    reposicion: 'Reposición enviada a cocina.',
    lista: 'Reposición lista para entregar.',
    entregada: 'Reposición entregada. Incidencia resuelta.',
    cerrada: 'Incidencia cerrada.',
    solicitada: 'Solicitud de devolución registrada.',
    aprobada: 'Devolución autorizada. Falta entregar el dinero.',
    rechazada: 'Solicitud rechazada.',
    devuelta: 'Reembolso registrado correctamente.'
};

function permisos(user) {
    const roles = user.roles || [];
    const admin = roles.includes('Administrador');
    const caja = roles.includes('Cajero restaurante');
    const mesero = roles.includes('Mesero');
    const supervisor = roles.includes('Jefe de cocina');
    const cocina = roles.includes('Cocina') || supervisor;
    return {
        admin, caja, mesero, cocina, supervisor,
        financiero: admin || caja,
        soloCocina: cocina && !supervisor && !admin && !caja && !mesero,
        registrar: admin || caja || mesero || supervisor,
        cerrar: admin || caja || supervisor
    };
}

function mostrarError(req, res, error) {
    console.error('Incidencias:', error);
    const esperado = [400, 403, 404, 409].includes(error.status);
    return res.status(esperado ? error.status : 500).render('Incidencias', {
        user: req.user,
        permisos: permisos(req.user),
        pedidos: [], detalle: null, buscar: '',
        regreso: /^\d+$/.test(req.params.id || '') ? `${ruta}/${req.params.id}` : ruta,
        aviso: esperado ? error.message : 'No se pudo completar la operación.',
        tipoAviso: 'error'
    });
}

exports.listar = async (req, res) => {
    try {
        const acceso = permisos(req.user);
        const buscar = typeof req.query.buscar === 'string' ? req.query.buscar.trim() : '';
        const fechas = Fecha.filtro(req.query.fecha);
        const modo = !acceso.soloCocina && req.query.modo === 'historial' ? 'historial' : 'pendientes';
        const pedidos = await Modelo.listar(buscar, acceso.soloCocina, acceso.financiero, fechas, modo);
        return res.render('Incidencias', {
            user: req.user, permisos: acceso, pedidos, detalle: null, buscar, fechas, modo,
            regreso: null, ...Avisos.obtener(req, mensajes)
        });
    } catch (error) {
        return mostrarError(req, res, error);
    }
};

exports.mostrar = async (req, res) => {
    try {
        const acceso = permisos(req.user);
        const detalle = await Modelo.consultar(req.params.id, acceso.financiero, acceso.soloCocina);
        return res.render('Incidencias', {
            user: req.user, permisos: acceso, pedidos: [], detalle, buscar: '',
            regreso: null, ...Avisos.obtener(req, mensajes)
        });
    } catch (error) {
        return mostrarError(req, res, error);
    }
};

// Avisos de trabajo para cocina, meseros y supervisión.
exports.pendientesPanel = panel => async (req, res) => {
    try {
        const pendientes = await Modelo.pendientesPanel(panel);
        return res.set('Cache-Control', 'no-store').json({ pendientes });
    } catch (error) {
        console.error('Pendientes de incidencias:', error);
        return res.status(500).json({ error: 'No se pudieron consultar las incidencias.' });
    }
};

// Los permisos de cada acción están en el router.
function ejecutar(accion, codigo, volverLista = false) {
    return async (req, res) => {
        try {
            await accion(req);
            return Avisos.exito(res, volverLista ? ruta : `${ruta}/${req.params.id}`, codigo);
        } catch (error) {
            return mostrarError(req, res, error);
        }
    };
}

exports.registrar = ejecutar(req => Modelo.registrar(req.params.id, req.user.id, req.body), 'creada');
exports.reponer = ejecutar(req => Modelo.reposicion(req.params.id, req.params.incidencia, req.user.id, 'solicitar'), 'reposicion');
exports.lista = ejecutar(req => Modelo.reposicion(req.params.id, req.params.incidencia, req.user.id, 'lista'), 'lista', true);
exports.entregar = ejecutar(req => Modelo.reposicion(req.params.id, req.params.incidencia, req.user.id, 'entregar'), 'entregada');
exports.cerrar = ejecutar(req => Modelo.cerrarSinCompensacion(req.params.id, req.params.incidencia, req.user.id, req.body.motivo), 'cerrada');
exports.solicitar = ejecutar(req => Modelo.solicitarDevolucion(req.params.id, req.params.incidencia, req.user.id), 'solicitada');
exports.aprobar = ejecutar(req => Modelo.revisar(req.params.id, req.params.solicitud, req.user.id, true), 'aprobada');
exports.rechazar = ejecutar(req => Modelo.revisar(req.params.id, req.params.solicitud, req.user.id, false, req.body.motivo), 'rechazada');
exports.devolver = ejecutar(req => Modelo.devolver(req.params.id, req.params.solicitud, req.user.id, req.body), 'devuelta');
