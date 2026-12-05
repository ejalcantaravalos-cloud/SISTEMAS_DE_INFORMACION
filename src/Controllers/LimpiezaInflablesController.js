
'use strict';

const LimpiezaInflablesModel = require('../models/LimpiezaInflablesModel');
const Avisos = require('../utils/Avisos');

const RESULTADOS = new Set([
    'DISPONIBLE',
    'REQUIERE_LIMPIEZA',
    'MANTENIMIENTO',
    'FUERA_SERVICIO'
]);

// Mostrar pantalla de limpieza

exports.inicio = async (req, res, next) => {

    try {

        const inflables =
            await LimpiezaInflablesModel.listar();

        const mensajes = Avisos.obtener(req, {
            guardado: 'Revisión registrada correctamente.'
        });

        return res.render('VistaLimpiezaInflables', {
            user: req.user,
            inflables,
            ...mensajes
        });

    } catch (error) {

        console.error(
            'Error al consultar inflables:',
            error
        );

        return next(error);
    }
};

// Guardar resultado de revisión

exports.registrarRevision = async (req, res, next) => {

    try {

        const inflableId = Number(req.params.id);

        const usuarioId = Number(
            req.user?.id ?? req.user?.id_usuario
        );

        const resultado = String(
            req.body.resultado || ''
        ).trim();

        const observaciones = String(
            req.body.observaciones || ''
        ).trim();

        // Validar usuario
        if (
            !Number.isSafeInteger(usuarioId) ||
            usuarioId <= 0
        ) {
            return res.sendStatus(401);
        }

        // Validar inflable
        if (
            !Number.isSafeInteger(inflableId) ||
            inflableId <= 0
        ) {
            return res.status(400).send(
                'ID de inflable inválido.'
            );
        }

        // Validar resultado
        if (!RESULTADOS.has(resultado)) {
            return res.status(400).send(
                'Resultado de revisión inválido.'
            );
        }

        // Validar observaciones
        if (observaciones.length > 2000) {
            return res.status(400).send(
                'Las observaciones son demasiado largas.'
            );
        }
      
        if (
            ['MANTENIMIENTO', 'FUERA_SERVICIO']
                .includes(resultado) && !observaciones
                ) {
                    return res.status(400).send(
                    'Debes especificar el motivo del estado del inflable.'
                    );
                }

        // Los daños solo se registran al recibir una renta
        const idRecibido = String(req.body.reservacion_id ?? '');
        const reservacionId = idRecibido === '0' ? null : Number(idRecibido);
        const condicion = reservacionId === null ? null : String(req.body.condicion || '');
        const importe = String(req.body.cargo_dano ?? '0').trim();
        const cargo = Number(importe);
        if ((reservacionId !== null && (!/^\d+$/.test(idRecibido) ||
                !Number.isSafeInteger(reservacionId) || reservacionId <= 0)) ||
            (reservacionId !== null && !['SIN_DANOS', 'DESGASTE', 'DANO_CLIENTE'].includes(condicion)) ||
            !/^\d{1,10}(\.\d{1,2})?$/.test(importe) ||
            (cargo > 0 && condicion !== 'DANO_CLIENTE') ||
            (condicion === 'DANO_CLIENTE' && !observaciones)) {
            return res.status(400).send('Revisa los datos del daño y su importe.');
        }

        // Registrar revisión
        await LimpiezaInflablesModel.registrar({
            inflableId,
            usuarioId,
            resultado,
            observaciones,
            reservacionId,
            condicion,
            cargo
        });

        // Regresar a la vista
        return res.redirect(
            '/limpieza/inflables?aviso=guardado'
        );

    } catch (error) {

        if (error.codigo === 'CONFLICTO') {
            return Avisos.exito(res, '/limpieza/inflables', 'error_conflicto');
        }

        if (error.codigo === 'NO_EXISTE') {
            return res.status(404).send(error.message);
        }

        console.error(
            'Error al registrar revisión:',
            error
        );

        return next(error);
    }
};
