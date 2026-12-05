'use strict';

const db = require('../Database/db').promise();
const Limpieza = require('./LimpiezaInflablesModel');
const GARANTIA = 'GARANTIA_INFLABLE';
const DANO = 'DANO_INFLABLE';
const METODOS = ['EFECTIVO', 'TARJETA', 'TRANSFERENCIA'];

function exigir(ok, mensaje) {
    if (!ok) {
        const error = new Error(mensaje);
        error.status = 409;
        throw error;
    }
}

function centavos(valor) {
    const n = Math.round(Number(valor) * 100);
    exigir(Number.isSafeInteger(n) && n >= 0, 'Importe inválido.');
    return n;
}

const pesos = n => (n / 100).toFixed(2);

function calcular(garantia, dano) {
    const g = centavos(garantia);
    const d = centavos(dano);
    return { retenido: Math.min(g, d), devolver: Math.max(0, g - d), cobrar: Math.max(0, d - g) };
}

async function filas(c, sql, parametros = []) {
    const [r] = await c.query(sql, parametros);
    return r;
}

async function registrarPago(c, reserva, turno, usuario, metodo, concepto, importe) {
    const [mp] = await filas(c, 'SELECT id FROM metodo_pago WHERE codigo = ?', [metodo]);
    const [cp] = await filas(c, 'SELECT id FROM concepto_pago WHERE codigo = ?', [concepto]);
    exigir(mp && cp && importe > 0, 'Revisa el catálogo de pagos.');
    const pago = await filas(c, `INSERT INTO pago (operacion_id, metodo_pago_id, turno_caja_id, usuario_id, importe)
        VALUES (?, ?, ?, ?, ?)`, [reserva.operacion_id, mp.id, turno.id, usuario, pesos(importe)]);
    await c.query(`INSERT INTO pago_aplicacion (pago_id, servicio_contratado_id, concepto_pago_id, importe)
        VALUES (?, ?, ?, ?)`, [pago.insertId, reserva.servicio_contratado_id, cp.id, pesos(importe)]);
}

async function aplicaciones(c, servicio) {
    return filas(c, `SELECT pa.importe, cp.codigo, p.metodo_pago_id, mp.codigo AS metodo
        FROM pago_aplicacion pa JOIN concepto_pago cp ON cp.id = pa.concepto_pago_id
        JOIN pago p ON p.id = pa.pago_id JOIN metodo_pago mp ON mp.id = p.metodo_pago_id
        WHERE pa.servicio_contratado_id = ? ORDER BY pa.id FOR UPDATE`, [servicio]);
}

function sumar(pagos, codigos) {
    return pagos.filter(p => codigos.includes(p.codigo)).reduce((n, p) => n + centavos(p.importe), 0);
}

class GarantiasInflablesModel {
    static async listar() {
        return filas(db, `SELECT ri.id, ri.reservacion_id, ri.estado, ri.garantia_acordada,
            j.nombre AS inflable, cl.nombre AS cliente, rv.id AS revision_id,
            rv.cargo_dano, rv.fecha_cierre_economico,
            (SELECT COALESCE(SUM(pa.importe),0) FROM pago_aplicacion pa
                JOIN concepto_pago cp ON cp.id = pa.concepto_pago_id
                WHERE pa.servicio_contratado_id = ri.servicio_contratado_id AND cp.codigo = 'GARANTIA_INFLABLE') AS garantia_recibida,
            (SELECT mp.codigo FROM pago_aplicacion pa JOIN concepto_pago cp ON cp.id = pa.concepto_pago_id
                JOIN pago p ON p.id = pa.pago_id JOIN metodo_pago mp ON mp.id = p.metodo_pago_id
                WHERE pa.servicio_contratado_id = ri.servicio_contratado_id AND cp.codigo = 'GARANTIA_INFLABLE' LIMIT 1) AS metodo_garantia,
            (SELECT COALESCE(SUM(pa.importe),0) FROM pago_aplicacion pa JOIN concepto_pago cp ON cp.id = pa.concepto_pago_id
                WHERE pa.servicio_contratado_id = ri.servicio_contratado_id AND cp.codigo IN ('ANTICIPO','SALDO','TOTAL')) AS renta_pagada,
            ri.tarifa_acordada, DATE_FORMAT(ri.inicio, '%Y-%m-%d %H:%i:%s') AS inicio_sql,
            DATE_FORMAT(ri.fin, '%Y-%m-%d %H:%i:%s') AS fin_sql
            FROM reservacion_inflable ri JOIN juegos_inflables j ON j.id = ri.inflable_id
            JOIN reservaciones r ON r.id = ri.reservacion_id JOIN clientes cl ON cl.id = r.cliente_id
            LEFT JOIN revision_inflable rv ON rv.id = (SELECT MIN(id) FROM revision_inflable WHERE reservacion_inflable_id = ri.id)
            WHERE ri.incluido_en_reservacion_salon_id IS NULL AND ri.estado <> 'Cancelada'
            AND (ri.estado IN ('Reservada','En uso') OR (ri.estado = 'Finalizada' AND (ri.garantia_acordada > 0 OR rv.cargo_dano > 0 OR rv.condicion_devolucion IS NOT NULL)))
            ORDER BY rv.fecha_cierre_economico IS NOT NULL, ri.inicio DESC, ri.id DESC`);
    }

    static async cancelacionesPendientes() {
        const solicitudes = await filas(db, `SELECT ri.id, ri.reservacion_id, j.nombre AS inflable, cl.nombre AS cliente,
            ri.servicio_contratado_id, sd.id AS solicitud_id, sd.importe_solicitado, ca.responsabilidad
            FROM solicitud_devolucion sd JOIN cancelacion ca ON ca.id = sd.cancelacion_id
            JOIN reservacion_inflable ri ON ri.servicio_contratado_id = sd.servicio_contratado_id
            JOIN juegos_inflables j ON j.id = ri.inflable_id
            JOIN reservaciones r ON r.id = ri.reservacion_id JOIN clientes cl ON cl.id = r.cliente_id
            WHERE ri.incluido_en_reservacion_salon_id IS NULL AND ri.estado = 'Cancelada'
              AND ca.servicio_contratado_id = ri.servicio_contratado_id
              AND ca.responsabilidad IN ('CLIENTE','NEGOCIO')
              AND sd.estado IN ('SOLICITADA','APROBADA') AND sd.importe_solicitado IS NOT NULL
            ORDER BY sd.id DESC`);
        for (const s of solicitudes) {
            const negocio = s.responsabilidad === 'NEGOCIO';
            s.metodos = await filas(db, `SELECT mp.codigo, SUM(pa.importe) AS importe FROM pago_aplicacion pa
                JOIN concepto_pago cp ON cp.id = pa.concepto_pago_id JOIN pago p ON p.id = pa.pago_id
                JOIN metodo_pago mp ON mp.id = p.metodo_pago_id WHERE pa.servicio_contratado_id = ?
                AND ${negocio ? "cp.codigo <> 'RETENCION_REAGENDA'" : "cp.codigo IN ('GARANTIA_INFLABLE','SALDO','TOTAL')"}
                GROUP BY mp.codigo`, [s.servicio_contratado_id]);
        }
        return solicitudes;
    }

    // El dinero se registra solo después de la confirmación del cajero.
    static async operar(id, usuario, datos) {
        exigir(Number.isSafeInteger(id) && id > 0 && Number.isSafeInteger(usuario) && usuario > 0, 'Folio inválido.');
        exigir(datos.confirmado === '1', 'Confirma la operación antes de guardarla.');
        exigir(['cobrar', 'entregar', 'cerrar', 'devolver_cancelacion'].includes(datos.accion), 'Operación inválida.');
        const c = await db.getConnection();
        try {
            await c.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
            await c.beginTransaction();
            const [turno] = await filas(c, `SELECT t.id FROM turno_caja t JOIN caja j ON j.id = t.caja_id
                WHERE t.usuario_id = ? AND t.cierre IS NULL AND j.activo = 1 LIMIT 1 FOR UPDATE`, [usuario]);
            exigir(turno, 'Abre tu turno de caja.');
            const [ref] = await filas(c, `SELECT sc.operacion_id FROM reservacion_inflable ri
                JOIN servicio_contratado sc ON sc.id = ri.servicio_contratado_id
                WHERE ri.id = ? AND ri.incluido_en_reservacion_salon_id IS NULL`, [id]);
            exigir(ref, 'No se encontró una renta individual.');
            await filas(c, 'SELECT id FROM operacion WHERE id = ? FOR UPDATE', [ref.operacion_id]);
            const [r] = await filas(c, `SELECT ri.*, DATE_FORMAT(ri.inicio,'%Y-%m-%d %H:%i:%s') AS inicio_sql,
                DATE_FORMAT(ri.fin,'%Y-%m-%d %H:%i:%s') AS fin_sql FROM reservacion_inflable ri
                WHERE id = ? AND incluido_en_reservacion_salon_id IS NULL FOR UPDATE`, [id]);
            exigir(r, 'La renta ya no está disponible.');
            r.operacion_id = ref.operacion_id;
            await filas(c, 'SELECT id FROM servicio_contratado WHERE id = ? FOR UPDATE', [r.servicio_contratado_id]);
            const pagos = await aplicaciones(c, r.servicio_contratado_id);
            const garantia = sumar(pagos, [GARANTIA]);
            const acordada = centavos(r.garantia_acordada);
            const renta = sumar(pagos, ['ANTICIPO', 'SALDO', 'TOTAL']);
            const ahora = Limpieza.ahoraLocal();
            if (datos.accion === 'cobrar') {
                exigir(r.estado === 'Reservada' && ahora < r.fin_sql, 'La renta no está vigente.');
                exigir(acordada > 0 && garantia === 0, 'La garantía ya está cubierta o no se requiere.');
                exigir(datos.importe === pesos(acordada), 'El importe cambió. Actualiza la pantalla.');
                exigir(METODOS.includes(datos.metodo), 'Método de pago inválido.');
                await registrarPago(c, r, turno, usuario, datos.metodo, GARANTIA, acordada);
            } else if (datos.accion === 'entregar') {
                exigir(r.estado === 'Reservada' && ahora >= r.inicio_sql && ahora < r.fin_sql, 'La entrega debe realizarse dentro del periodo de renta.');
                exigir(garantia === acordada && renta >= centavos(r.tarifa_acordada), 'Liquida la renta y la garantía antes de entregar.');
                const [j] = await filas(c, 'SELECT activo FROM juegos_inflables WHERE id = ? FOR UPDATE', [r.inflable_id]);
                const [revision] = await filas(c, 'SELECT resultado FROM revision_inflable WHERE inflable_id = ? ORDER BY fecha DESC, id DESC LIMIT 1', [r.inflable_id]);
                const pendientes = await filas(c, `SELECT ri.id FROM reservacion_inflable ri WHERE ri.inflable_id = ? AND ri.id <> ?
                    AND ri.estado <> 'Cancelada' AND ri.inicio < ? AND (ri.estado = 'En uso' OR (ri.fin <= ? AND (ri.estado = 'Reservada' OR (${Limpieza.condicionPendiente}))))`, [r.inflable_id, id, ahora, ahora, ahora]);
                const incidencias = await filas(c, "SELECT id FROM incidencia_servicio WHERE servicio_contratado_id = ? AND estado <> 'RESUELTA' FOR UPDATE", [r.servicio_contratado_id]);
                exigir(j && Number(j.activo) === 1 && (!revision || revision.resultado === 'DISPONIBLE') && !pendientes.length && !incidencias.length, 'El inflable requiere revisión o tiene una incidencia pendiente.');
                await c.query("UPDATE reservacion_inflable SET estado = 'En uso' WHERE id = ?", [id]);
            } else if (datos.accion === 'devolver_cancelacion') {
                exigir(r.estado === 'Cancelada', 'La renta no está cancelada.');
                exigir(Number.isSafeInteger(Number(datos.solicitud)) && Number(datos.solicitud) > 0, 'Solicitud inválida.');
                const [sd] = await filas(c, `SELECT sd.*, ca.responsabilidad FROM solicitud_devolucion sd
                    JOIN cancelacion ca ON ca.id = sd.cancelacion_id AND ca.servicio_contratado_id = sd.servicio_contratado_id
                    WHERE sd.id = ? AND sd.servicio_contratado_id = ? AND sd.estado IN ('SOLICITADA','APROBADA') FOR UPDATE`,
                    [Number(datos.solicitud), r.servicio_contratado_id]);
                exigir(sd && sd.importe_solicitado !== null, 'La solicitud ya cambió o no tiene importe.');
                const anteriores = await filas(c, `SELECT d.id FROM devolucion d JOIN solicitud_devolucion s ON s.id = d.solicitud_devolucion_id
                    WHERE s.servicio_contratado_id = ? FOR UPDATE`, [r.servicio_contratado_id]);
                exigir(!anteriores.length, 'Existe una devolución anterior. Revisa el caso.');
                const negocio = sd.responsabilidad === 'NEGOCIO';
                exigir(negocio || sd.responsabilidad === 'CLIENTE', 'Revisa la responsabilidad registrada.');
                const elegibles = pagos.filter(p => negocio ? p.codigo !== 'RETENCION_REAGENDA' : [GARANTIA, 'SALDO', 'TOTAL'].includes(p.codigo));
                const metodos = new Map();
                for (const p of elegibles) metodos.set(p.metodo_pago_id, (metodos.get(p.metodo_pago_id) || 0) + centavos(p.importe));
                const total = [...metodos.values()].reduce((a,b) => a+b, 0);
                exigir(total > 0 && total === centavos(sd.importe_solicitado) && datos.importe === pesos(total), 'El importe de devolución cambió.');
                for (const [metodo, importe] of metodos) {
                    if (!importe) continue;
                    await c.query(`INSERT INTO devolucion (solicitud_devolucion_id, metodo_pago_id, turno_caja_id, usuario_id, importe)
                        VALUES (?, ?, ?, ?, ?)`, [sd.id, metodo, turno.id, usuario, pesos(importe)]);
                }
                await c.query("UPDATE solicitud_devolucion SET estado = 'CERRADA' WHERE id = ?", [sd.id]);
            } else {
                exigir(r.estado === 'Finalizada', 'Primero finaliza y revisa la renta.');
                const [rv] = await filas(c, 'SELECT * FROM revision_inflable WHERE reservacion_inflable_id = ? ORDER BY id LIMIT 1 FOR UPDATE', [id]);
                exigir(rv && !rv.fecha_cierre_economico, 'La revisión no existe o ya se cerró económicamente.');
                exigir(rv.condicion_devolucion || acordada === 0, 'La revisión no tiene condiciones de devolución registradas.');
                exigir(garantia === acordada, 'La garantía no coincide con la acordada.');
                exigir(renta >= centavos(r.tarifa_acordada), 'Liquida el saldo de renta antes de cerrar.');
                exigir(sumar(pagos, [DANO]) === 0, 'Ya existe un cobro de daños.');
                const f = calcular(pesos(garantia), rv.cargo_dano);
                exigir(datos.importe === pesos(f.cobrar || f.devolver), 'El importe cambió. Actualiza la pantalla.');
                if (f.cobrar) {
                    exigir(METODOS.includes(datos.metodo), 'Método de pago inválido.');
                    await registrarPago(c, r, turno, usuario, datos.metodo, DANO, f.cobrar);
                }
                if (f.devolver) {
                    const originales = pagos.filter(p => p.codigo === GARANTIA);
                    exigir(originales.length === 1, 'Revisa el método original de la garantía.');
                    const solicitud = await filas(c, `INSERT INTO solicitud_devolucion
                        (servicio_contratado_id, usuario_id, motivo, estado, importe_solicitado, revision_inflable_id)
                        VALUES (?, ?, 'Devolución de garantía de inflable', 'CERRADA', ?, ?)`, [r.servicio_contratado_id, usuario, pesos(f.devolver), rv.id]);
                    await c.query(`INSERT INTO devolucion (solicitud_devolucion_id, metodo_pago_id, turno_caja_id, usuario_id, importe)
                        VALUES (?, ?, ?, ?, ?)`, [solicitud.insertId, originales[0].metodo_pago_id, turno.id, usuario, pesos(f.devolver)]);
                }
                // La parte retenida ya entró a caja, no es un nuevo pago.
                await c.query('UPDATE revision_inflable SET fecha_cierre_economico = UTC_TIMESTAMP(), usuario_cierre_economico_id = ? WHERE id = ?', [usuario, rv.id]);
            }
            await c.commit();
        } catch (error) {
            await c.rollback();
            throw error;
        } finally {
            c.release();
        }
    }
}

module.exports = GarantiasInflablesModel;
module.exports.calcular = calcular;
