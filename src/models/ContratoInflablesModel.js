'use strict';

const db = require('../Database/db').promise();
const { generarContrato } = require('../utils/ContratoInflables');

function exigir(ok, mensaje, status = 409) {
    if (!ok) throw Object.assign(new Error(mensaje), { status });
}

async function filas(c, sql, valores = []) {
    const [r] = await c.query(sql, valores);
    return r;
}

const datos = `SELECT ri.id, ri.reservacion_id, ri.estado, ri.tarifa_acordada, ri.garantia_acordada,
    ri.direccion_instalacion, ri.referencias_ubicacion, ri.tipo_lugar,
    DATE_FORMAT(COALESCE(ri.fecha_instalacion, DATE(ri.inicio)), '%Y-%m-%d') AS fecha_instalacion,
    DATE_FORMAT(ri.fin - INTERVAL 1 SECOND, '%Y-%m-%d') AS fecha_evento,
    DATE_FORMAT(ri.inicio, '%Y-%m-%d %H:%i:%s') AS inicio_sql,
    DATE_FORMAT(ri.fin, '%Y-%m-%d %H:%i:%s') AS fin_sql,
    r.nombre_evento, r.tipo_evento, cl.nombre AS cliente, cl.telefono, cl.email,
    j.nombre AS inflable, j.largo_m, j.ancho_m, j.alto_m, j.requisitos_instalacion,
    (SELECT COALESCE(SUM(pa.importe),0) FROM pago_aplicacion pa JOIN concepto_pago cp ON cp.id = pa.concepto_pago_id
        WHERE pa.servicio_contratado_id = ri.servicio_contratado_id AND cp.codigo IN ('ANTICIPO','SALDO','TOTAL')) AS pagado,
    (SELECT COALESCE(SUM(pa.importe),0) FROM pago_aplicacion pa JOIN concepto_pago cp ON cp.id = pa.concepto_pago_id
        WHERE pa.servicio_contratado_id = ri.servicio_contratado_id AND cp.codigo = 'ANTICIPO') AS anticipo,
    (SELECT COALESCE(SUM(pa.importe),0) FROM pago_aplicacion pa JOIN concepto_pago cp ON cp.id = pa.concepto_pago_id
        WHERE pa.servicio_contratado_id = ri.servicio_contratado_id AND cp.codigo = 'GARANTIA_INFLABLE') AS garantia_recibida
    FROM reservacion_inflable ri JOIN reservaciones r ON r.id = ri.reservacion_id
    JOIN clientes cl ON cl.id = r.cliente_id JOIN juegos_inflables j ON j.id = ri.inflable_id
    WHERE ri.reservacion_id = ? AND ri.incluido_en_reservacion_salon_id IS NULL`;

async function reserva(c, id) {
    const r = await filas(c, datos, [id]);
    exigir(r.length === 1, 'No se encontró una renta individual de inflables.', 404);
    return r[0];
}

async function versiones(c, id, bloquear = false) {
    return filas(c, `SELECT id, version, folio, fecha_generacion, fecha_firma,
        archivo_pdf_generado IS NOT NULL AS generado, archivo_pdf_url IS NOT NULL AS firmado
        FROM contrato WHERE reservacion_id = ? AND tipo = 'INFLABLE'
        ORDER BY version DESC ${bloquear ? 'FOR UPDATE' : ''}`, [id]);
}

// Mismo orden de bloqueo que las modificaciones de reservación.
async function bloquear(c, id) {
    const [ref] = await filas(c, `SELECT ri.id, sc.operacion_id FROM reservacion_inflable ri
        JOIN servicio_contratado sc ON sc.id = ri.servicio_contratado_id
        WHERE ri.reservacion_id = ? AND ri.incluido_en_reservacion_salon_id IS NULL`, [id]);
    exigir(ref, 'Reservación inexistente.', 404);
    await filas(c, 'SELECT id FROM operacion WHERE id = ? FOR UPDATE', [ref.operacion_id]);
    await filas(c, 'SELECT id FROM reservacion_inflable WHERE id = ? FOR UPDATE', [ref.id]);
    await filas(c, 'SELECT id FROM reservaciones WHERE id = ? FOR UPDATE', [id]);
}

async function transaccion(fn) {
    const c = await db.getConnection();
    try {
        await c.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
        await c.beginTransaction();
        const resultado = await fn(c);
        await c.commit();
        return resultado;
    } catch (error) {
        await c.rollback();
        throw error;
    } finally {
        c.release();
    }
}

async function nuevaVersion(c, id, usuario, version) {
    const folio = `INF-${id}-V${version}`;
    const resultado = await filas(c, `INSERT INTO contrato (reservacion_id, usuario_id, folio, tipo, version, fecha_generacion)
        VALUES (?, ?, ?, 'INFLABLE', ?, UTC_TIMESTAMP())`, [id, usuario, folio, version]);
    return { id: resultado.insertId, folio, version, generado: 0, firmado: 0 };
}

class ContratoInflablesModel {
    static async consultar(id) {
        const r = await reserva(db, id);
        return { reserva: r, versiones: await versiones(db, id) };
    }

    static async generar(id, usuario) {
        return transaccion(async c => {
            await bloquear(c, id);
            const r = await reserva(c, id);
            exigir(r.estado === 'Reservada', 'Solo se emiten contratos para rentas reservadas.');
            const [actual] = await versiones(c, id, true);
            // Un documento emitido no cambia al volver a descargarlo.
            if (actual?.generado) return actual.version;
            exigir(!actual?.firmado && !actual?.fecha_firma, 'El contrato anterior ya está firmado. No se puede reconstruir como si fuera el original.');
            const contrato = actual || await nuevaVersion(c, id, usuario, 1);
            const fecha_local = new Intl.DateTimeFormat('es-MX', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Mexico_City' }).format(new Date());
            const pdf = generarContrato(r, { ...contrato, fecha_local });
            await c.query('UPDATE contrato SET archivo_pdf_generado = ?, fecha_generacion = UTC_TIMESTAMP(), usuario_id = ? WHERE id = ?', [pdf, usuario, contrato.id]);
            return contrato.version;
        });
    }

    static async descargar(id, version) {
        await reserva(db, id);
        const [r] = await filas(db, `SELECT folio, archivo_pdf_generado FROM contrato
            WHERE reservacion_id = ? AND tipo = 'INFLABLE' AND version = ?`, [id, version]);
        exigir(r?.archivo_pdf_generado, 'No hay PDF generado para esta versión.', 404);
        return r;
    }

    static async archivoFirmado(id, version) {
        await reserva(db, id);
        const [r] = await filas(db, `SELECT archivo_pdf_url FROM contrato
            WHERE reservacion_id = ? AND tipo = 'INFLABLE' AND version = ?`, [id, version]);
        exigir(r?.archivo_pdf_url, 'No hay contrato firmado para esta versión.', 404);
        return r.archivo_pdf_url;
    }

    static async validarFirma(id, version) {
        const { reserva: r, versiones: [actual] } = await this.consultar(id);
        exigir(r.estado !== 'Cancelada' && actual && Number(actual.version) === version && actual.generado && !actual.firmado && !actual.fecha_firma,
            'Genera primero el contrato vigente. La versión cambió o ya está firmada.');
    }

    static async guardarFirma(id, version, url) {
        return transaccion(async c => {
            await bloquear(c, id);
            const r = await reserva(c, id);
            const [actual] = await versiones(c, id, true);
            exigir(r.estado !== 'Cancelada' && actual && Number(actual.version) === version && actual.generado && !actual.firmado && !actual.fecha_firma,
                'La versión cambió o ya está firmada.');
            await c.query('UPDATE contrato SET archivo_pdf_url = ?, fecha_firma = UTC_TIMESTAMP() WHERE id = ?', [url, actual.id]);
        });
    }

    // Se llama dentro de la transacción de modificación, con la reserva bloqueada.
    static async actualizarVersion(c, id, usuario) {
        const [actual] = await versiones(c, id, true);
        if (!actual) return;
        if (!actual.generado && !actual.firmado && !actual.fecha_firma) return;
        await nuevaVersion(c, id, usuario, Number(actual.version) + 1);
    }
}

module.exports = ContratoInflablesModel;
