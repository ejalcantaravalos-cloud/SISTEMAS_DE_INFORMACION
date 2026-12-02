'use strict';

const Modelo = require('../models/DisponibilidadModel');
const Avisos = require('../utils/Avisos');

const ruta = '/ordenes/cocina/disponibilidad';

const mensajes = {
    agotado: 'Platillo marcado como agotado.',
    disponible: 'El platillo está disponible nuevamente.',
    error_no_encontrado: 'El platillo ya no está activo o no existe.'
};

exports.listar = async (req, res) => {
    try {
        const platillos = await Modelo.listar();
        return res.render('DisponibilidadCocina', {
            user: req.user,
            platillos,
            errorConsulta: false,
            ...Avisos.obtener(req, mensajes)
        });
    } catch (error) {
        console.error('Error al consultar disponibilidad:', error);
        return res.status(500).render('DisponibilidadCocina', {
            user: req.user,
            platillos: [],
            errorConsulta: true,
            aviso: 'No se pudo consultar la disponibilidad.',
            tipoAviso: 'error'
        });
    }
};

exports.cambiar = async (req, res) => {
    try {
        const disponible = req.body.disponible;
        await Modelo.cambiar(req.params.id, disponible);

        return Avisos.exito(res, ruta,
            disponible === '1' ? 'disponible' : 'agotado');
    } catch (error) {
        return Avisos.error(res, error, ruta);
    }
};
