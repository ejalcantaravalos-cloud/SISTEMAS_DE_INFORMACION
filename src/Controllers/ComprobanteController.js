'use strict';

const Comprobante = require('../models/ComprobanteModel');
const Orden = require('../models/OrdenModel');
const Avisos = require('../utils/Avisos');

const ruta = '/ordenes/tickets';
const mensajes = {
    ticket_emitido: 'Ticket registrado correctamente.'
};

// 1. Historial de compras
exports.listar = async (req, res) => {
    const busqueda = typeof req.query.buscar === 'string' ? req.query.buscar.trim() : '';

    try {
        const compras = await Comprobante.listar(req.user, busqueda);

        return res.render('HistorialTickets', {
            user: req.user,
            compras,
            busqueda,
            ...Avisos.obtener(req, mensajes)
        });
    } catch (error) {
        console.error(error);

        return res.status(error.status || 500).render('HistorialTickets', {
            user: req.user,
            compras: [],
            busqueda,
            aviso: error.status ? error.message : 'No se pudieron consultar las compras.',
            tipoAviso: 'error'
        });
    }
};

// 2. Imprimir o consultar un ticket
exports.mostrar = async (req, res) => {
    try {
        const compra = await Comprobante.consultar(req.user, req.params.id);
        const datos = await Orden.obtenerOrdenParaCobro(compra.id, compra.usuario_id, true);

        return res.render('TicketRestaurante', {
            user: req.user,
            compra,
            ...datos,
            ...Avisos.obtener(req, mensajes)
        });
    } catch (error) {
        return Avisos.error(res, error, ruta);
    }
};

// 3. Emitir tickets de compras anteriores
exports.emitir = async (req, res) => {
    try {
        await Comprobante.emitirAnterior(req.user, req.params.id);

        return Avisos.exito(res, `${ruta}/${req.params.id}`, 'ticket_emitido');
    } catch (error) {
        return Avisos.error(res, error, ruta);
    }
};
