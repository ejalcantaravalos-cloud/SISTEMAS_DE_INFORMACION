
'use strict';

const Incidencias = require('./IncidenciasServiciosModel');
const db = require('../Database/db').promise();

function ahoraLocal() {
    return new Intl.DateTimeFormat('sv-SE', {
        timeZone: 'America/Mexico_City', year: 'numeric', month: '2-digit',
        day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
        hourCycle: 'h23'
    }).format(new Date());
}

// Solo eventos que todavía no tienen una revisión vinculada
const PENDIENTE = `ri.estado = 'Finalizada' AND ri.fin <= ?
    AND NOT EXISTS (SELECT 1 FROM revision_inflable anterior
        WHERE anterior.reservacion_inflable_id = ri.id)`;

class LimpiezaInflablesModel {

    static get condicionPendiente() {
        return PENDIENTE;
    }

    static ahoraLocal() {
        return ahoraLocal();
    }

    // Consultar los inflables y su última revisión
    static async listar() {

        const [filas] = await db.query(`
            SELECT
                j.id,
                j.nombre,
                j.activo,
                i.url AS imagen,
                i.descripcion AS descripcion_imagen,

                rv.id AS revision_id,
                rv.resultado AS ultimo_resultado,
                rv.fecha AS fecha_revision,
                rv.observaciones,
                rv.condicion_devolucion,
                rv.cargo_dano,

                rv.reservacion_inflable_id
                    AS revision_reservacion_id,

                u.nombre AS empleado_revision,

                pendiente.id AS reservacion_pendiente_id,
                pendiente.reservacion_id AS folio_pendiente,
                DATE_FORMAT(pendiente.fin - INTERVAL 1 SECOND, '%Y-%m-%d') AS fecha_evento,
                cliente.nombre AS cliente_pendiente

            FROM juegos_inflables AS j

            LEFT JOIN imagen_inflable AS i
                ON i.id = (
                    SELECT MIN(i2.id)
                    FROM imagen_inflable AS i2
                    WHERE i2.inflable_id = j.id
                )

            LEFT JOIN reservacion_inflable pendiente ON pendiente.id = (
                SELECT ri.id FROM reservacion_inflable ri
                WHERE ri.inflable_id = j.id AND ${PENDIENTE}
                ORDER BY ri.fin ASC, ri.id ASC
                LIMIT 1
            )
            LEFT JOIN reservaciones reserva ON reserva.id = pendiente.reservacion_id
            LEFT JOIN clientes cliente ON cliente.id = reserva.cliente_id

            LEFT JOIN revision_inflable AS rv
                ON rv.id = (
                    SELECT r2.id
                    FROM revision_inflable AS r2
                    WHERE r2.inflable_id = j.id
                    ORDER BY r2.fecha DESC, r2.id DESC
                    LIMIT 1
                )

            LEFT JOIN usuarios AS u
                ON u.id = rv.usuario_id

            ORDER BY j.nombre ASC, j.id ASC
        `, [ahoraLocal()]);

        return filas.map((fila) => {

            // Detectar si existe un evento terminado
            // que todavía no tenga su revisión vinculada.
            const eventoPendiente =
                fila.reservacion_pendiente_id != null;

            const ultimoResultado =
                fila.ultimo_resultado || 'SIN_REVISION';

            // Mantenimiento y fuera de servicio tienen
            // prioridad sobre una limpieza pendiente.
            const estadoCritico = [
                'MANTENIMIENTO',
                'FUERA_SERVICIO'
            ].includes(ultimoResultado);

            const estadoRevision = estadoCritico
                ? ultimoResultado
                : eventoPendiente
                    ? 'REQUIERE_LIMPIEZA'
                    : ultimoResultado;

            return {
                ...fila,
                estado_revision: estadoRevision,
                evento_pendiente: eventoPendiente
            };
        });
    }

    // Registrar una nueva revisión del inflable
    static async registrar({
        inflableId,
        usuarioId,
        resultado,
        observaciones,
        reservacionId,
        condicion,
        cargo
    }) {

        const conexion =
            typeof db.getConnection === 'function'
                ? await db.getConnection()
                : db;

        try {
            await conexion.beginTransaction();

            // Bloquear el registro mientras se revisa
            const [inflables] = await conexion.query(
                `SELECT id
                 FROM juegos_inflables
                 WHERE id = ?
                 FOR UPDATE`,
                [inflableId]
            );

            if (!inflables.length) {
                const error = new Error(
                    'El inflable no existe.'
                );

                error.codigo = 'NO_EXISTE';
                throw error;
            }

            // Verificar que la renta siga pendiente de revisión
            const [reservaciones] = await conexion.query(`
                SELECT ri.id
                FROM reservacion_inflable ri
                WHERE ri.inflable_id = ? AND ${PENDIENTE}
                ORDER BY ri.fin ASC, ri.id ASC
                LIMIT 1 FOR UPDATE
            `, [inflableId, ahoraLocal()]);

            const pendienteId = reservaciones.length ? Number(reservaciones[0].id) : null;
            if (pendienteId !== reservacionId) {
                const error = new Error('La revisión pendiente cambió. Actualiza la pantalla.');
                error.codigo = 'CONFLICTO';
                throw error;
            }

            // Guardar la revisión
            const [revision] = await conexion.query(`
                INSERT INTO revision_inflable (
                    inflable_id,
                    usuario_id,
                    reservacion_inflable_id,
                    resultado,
                    observaciones,
                    condicion_devolucion,
                    cargo_dano
                )
                VALUES (?, ?, ?, ?, ?, ?, ?)
            `, [
                inflableId,
                usuarioId,
                reservacionId,
                resultado,
                observaciones || null,
                condicion,
                cargo
            ]);

            if (['MANTENIMIENTO', 'FUERA_SERVICIO'].includes(resultado)) {
                await Incidencias.reportarInflable(conexion, inflableId, usuarioId,
                    revision.insertId, observaciones || 'Inflable pendiente de reparación');
            }
            await conexion.commit();

        } catch (error) {

            await conexion.rollback();
            throw error;

        } finally {

            if (conexion !== db) {
                conexion.release();
            }
        }
    }
}

module.exports = LimpiezaInflablesModel;
