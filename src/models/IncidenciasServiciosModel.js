// La incidencia describe el problema; los pagos y cancelaciones se registran aparte.
class IncidenciasServiciosModel {
    static async reportarInflable(c, inflableId, usuarioId, revisionId, motivo) {
        await c.query(`INSERT INTO incidencia_servicio
            (servicio_contratado_id, usuario_id, revision_inflable_id, tipo, responsabilidad, motivo)
            SELECT servicio_contratado_id, ?, ?, 'SERVICIO_NO_DISPONIBLE', 'NEGOCIO', ?
            FROM reservacion_inflable WHERE inflable_id = ? AND estado = 'Reservada'
            ON DUPLICATE KEY UPDATE id = incidencia_servicio.id`, [usuarioId, revisionId, motivo, inflableId]);
    }

    static async listarInflables(c) {
        const [filas] = await c.query(`SELECT i.id, i.motivo, i.estado, i.fecha_contacto, i.observaciones_contacto,
            DATEDIFF(ri.inicio, ?) AS dias_restantes, ri.id AS renta_id,
            ri.reservacion_id, ri.incluido_en_reservacion_salon_id, j.nombre AS inflable,
            (SELECT resultado FROM revision_inflable WHERE inflable_id = j.id ORDER BY fecha DESC, id DESC LIMIT 1) AS estado_fisico,
            cl.nombre AS cliente, cl.telefono, DATE_FORMAT(ri.inicio,'%Y-%m-%d %H:%i') AS instalacion
            FROM incidencia_servicio i JOIN reservacion_inflable ri ON ri.servicio_contratado_id = i.servicio_contratado_id
            JOIN juegos_inflables j ON j.id = ri.inflable_id
            JOIN reservaciones r ON r.id = ri.reservacion_id JOIN clientes cl ON cl.id = r.cliente_id
            WHERE i.estado <> 'RESUELTA' AND ri.estado = 'Reservada' ORDER BY ri.inicio, i.id`, [require('./LimpiezaInflablesModel').ahoraLocal()]);
        return filas;
    }

    static async registrarContacto(c, id, usuarioId, observaciones) {
        const [r] = await c.query(`UPDATE incidencia_servicio i
            JOIN reservacion_inflable ri ON ri.servicio_contratado_id = i.servicio_contratado_id
            SET i.fecha_contacto = UTC_TIMESTAMP(), i.usuario_contacto_id = ?,
                i.observaciones_contacto = ?, i.estado = 'EN_ATENCION'
            WHERE i.id = ? AND i.estado <> 'RESUELTA' AND ri.estado = 'Reservada'
                AND i.fecha_contacto IS NULL`, [usuarioId, observaciones, id]);
        return r.affectedRows === 1;
    }

    static async confirmarReparacion(c, id, usuarioId) {
        const [referencias] = await c.query(`SELECT ri.inflable_id, ri.id AS renta_id
            FROM incidencia_servicio i JOIN reservacion_inflable ri ON ri.servicio_contratado_id = i.servicio_contratado_id
            WHERE i.id = ?`, [id]);
        const ref = referencias[0];
        if (!ref) return false;
        await c.query('SELECT id FROM juegos_inflables WHERE id = ? FOR UPDATE', [ref.inflable_id]);
        const [filas] = await c.query(`SELECT i.id FROM incidencia_servicio i
            JOIN reservacion_inflable ri ON ri.servicio_contratado_id = i.servicio_contratado_id
            JOIN juegos_inflables j ON j.id = ri.inflable_id
            WHERE i.id = ? AND i.estado <> 'RESUELTA' AND ri.estado = 'Reservada'
            AND ri.inflable_id = ? AND j.activo = 1 AND ri.inicio > ?
            AND (SELECT resultado FROM revision_inflable WHERE inflable_id = j.id ORDER BY fecha DESC, id DESC LIMIT 1) = 'DISPONIBLE'
            AND NOT EXISTS (SELECT 1 FROM reservacion_inflable pendiente WHERE pendiente.inflable_id = j.id
                AND pendiente.estado = 'Finalizada' AND pendiente.fin <= ? AND NOT EXISTS (
                    SELECT 1 FROM revision_inflable rv WHERE rv.reservacion_inflable_id = pendiente.id))
            FOR UPDATE`, [id, ref.inflable_id, require('./LimpiezaInflablesModel').ahoraLocal(), require('./LimpiezaInflablesModel').ahoraLocal()]);
        if (!filas.length) return false;
        await this.resolver(c, id, usuarioId, 'SIN_COMPENSACION', 'Caja confirmó que se puede cumplir el servicio original.');
        return true;
    }

    static async abierta(c, servicioId) {
        const [filas] = await c.query(`SELECT id FROM incidencia_servicio
            WHERE servicio_abierto = ? FOR UPDATE`, [servicioId]);
        return filas[0]?.id || null;
    }

    static async resolver(c, id, usuarioId, resolucion, motivo) {
        if (!id) return;
        await c.query(`UPDATE incidencia_servicio SET estado = 'RESUELTA', resolucion = ?,
            observaciones_resolucion = ?, usuario_resolucion_id = ?, fecha_resolucion = UTC_TIMESTAMP()
            WHERE id = ? AND estado <> 'RESUELTA'`, [resolucion, motivo, usuarioId, id]);
    }
}
module.exports = IncidenciasServiciosModel;
