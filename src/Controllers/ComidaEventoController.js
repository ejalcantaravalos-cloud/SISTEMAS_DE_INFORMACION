'use strict';

const Modelo = require('../models/ComidaEventoModel');
const Avisos = require('../utils/Avisos');
const ruta = '/ordenes/eventos-comida';

const mensajes = {
    enviada: 'Comanda del evento enviada correctamente.',
    tomada: 'Preparación del evento iniciada.',
    lista: 'Comida del evento lista para entregar.',
    entregada: 'Entrega de alimentos registrada correctamente.',
    error_conflicto: 'No se pudo avanzar la comanda. Revisa el estado, disponibilidad o inventario.'
};

function contexto(req) {
    const roles = req.user.roles || [];
    const admin = roles.includes('Administrador');
    const jefe = roles.includes('Jefe de cocina');
    const cocina = roles.includes('Cocina');
    const mesero = roles.includes('Mesero');
    return {
        enviar: admin || jefe || cocina,
        preparar: admin || jefe || cocina,
        entregar: admin || mesero,
        regreso: admin ? '/admin' : jefe ? '/jefe-cocina' : cocina ? '/ordenes/cocina'
            : mesero ? '/ordenes/mesero' : '/rentas/eventos'
    };
}

exports.listar = async (req, res) => {
    if (req.query.panel === '1') return exports.panel(req, res);
    try {
        const eventos = await Modelo.listar();
        return res.render('ComidaEventos', { user: req.user, eventos, permisos: contexto(req),
            ...Avisos.obtener(req, mensajes) });
    } catch (error) {
        console.error(error);
        return res.status(500).render('ComidaEventos', { user: req.user, eventos: [], permisos: contexto(req),
            aviso: 'No se pudo consultar la agenda de comida.', tipoAviso: 'error' });
    }
};

// Tarjetas del panel, sin cargar otra página completa.
exports.panel = async (req, res) => {
    try {
        const eventos = await Modelo.listar();
        return res.set('Cache-Control', 'no-store').render('partials/TarjetasComidaEventos', {
            eventos,
            permisos: contexto(req),
            compacto: true,
            hoyEvento: Modelo.ahoraLocal().slice(0, 10)
        });
    } catch (error) {
        console.error(error);
        return res.status(500).send('No se pudo consultar la agenda.');
    }
};

async function cambiar(req, res, accion, codigo) {
    const json = req.get('Accept') === 'application/json';
    try {
        if (accion === 'enviar') await Modelo.enviar(req.params.id, req.user.id);
        else await Modelo.avanzar(req.params.id, req.user.id, accion);
        if (json) return res.json({ mensaje: mensajes[codigo] });
        return Avisos.exito(res, ruta, codigo);
    } catch (error) {
        if (json) {
            const esperado = [400, 403, 404, 409].includes(error.status);
            if (!esperado) console.error(error);
            return res.status(esperado ? error.status : 500).json({
                error: esperado ? error.message : 'No se pudo completar la operación.'
            });
        }
        // Mostrar conflictos concretos sin incluir errores internos de MySQL.
        if ([400, 404, 409].includes(error.status)) {
            try {
                return res.status(error.status).render('ComidaEventos', {
                    user: req.user, eventos: await Modelo.listar(), permisos: contexto(req),
                    aviso: error.message, tipoAviso: 'error'
                });
            } catch (e) { return Avisos.error(res, e, ruta); }
        }
        return Avisos.error(res, error, ruta);
    }
}

exports.enviar = (req, res) => cambiar(req, res, 'enviar', 'enviada');
exports.tomar = (req, res) => cambiar(req, res, 'tomar', 'tomada');
exports.listo = (req, res) => cambiar(req, res, 'listo', 'lista');
exports.entregar = (req, res) => cambiar(req, res, 'entregar', 'entregada');
