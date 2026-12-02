'use strict';

const db = require('../Database/db').promise();
const Inventario = require('./InventarioEmpaquetadoModel');

function exigir(ok, mensaje, status = 409) {
    if (!ok) throw Object.assign(new Error(mensaje), { status });
}

function idValido(id) {
    return /^\d+$/.test(String(id)) && Number.isSafeInteger(Number(id)) && Number(id) > 0;
}

// Los horarios contratados son locales, no UTC.
function ahoraLocal(fecha = new Date()) {
    const partes = Object.fromEntries(new Intl.DateTimeFormat('es-MX', {
        timeZone: 'America/Mexico_City', year: 'numeric', month: '2-digit',
        day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
        hourCycle: 'h23'
    }).formatToParts(fecha).map(p => [p.type, p.value]));
    return `${partes.year}-${partes.month}-${partes.day} ${partes.hour}:${partes.minute}:${partes.second}`;
}

async function filas(conn, sql, params = []) {
    const [r] = await conn.query(sql, params);
    return r;
}

async function transaccion(fn) {
    const conn = await db.getConnection();
    try {
        await conn.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
        await conn.beginTransaction();
        const r = await fn(conn);
        await conn.commit();
        return r;
    } catch (error) {
        await conn.rollback();
        throw error;
    } finally {
        conn.release();
    }
}

const eventoSQL = `
    SELECT rs.id, rs.reservacion_id, rs.servicio_contratado_id,
           rs.estado AS estado_evento, sc.operacion_id,
           DATE_FORMAT(rs.inicio, '%Y-%m-%d %H:%i:%s') AS inicio,
           DATE_FORMAT(rs.fin, '%Y-%m-%d %H:%i:%s') AS fin,
           s.nombre AS salon, r.nombre_evento, rp.nombre_paquete,
           p.id AS pedido_id, p.estado AS estado_pedido
    FROM reservacion_salon rs
    JOIN reservacion_paquete rp ON rp.reservacion_salon_id = rs.id
        AND rp.reservacion_id = rs.reservacion_id
    JOIN reservaciones r ON r.id = rs.reservacion_id
    JOIN salones s ON s.id = rs.salon_id
    JOIN servicio_contratado sc ON sc.id = rs.servicio_contratado_id
    JOIN area_servicio a ON a.id = sc.area_servicio_id AND a.codigo = 'SALON'
    LEFT JOIN pedido p ON p.servicio_contratado_id = sc.id
        AND p.reservacion_id = rs.reservacion_id AND p.tipo_entrega = 'EVENTO'
`;

// 1. Agenda y cantidades contratadas
async function listar() {
    const hoy = ahoraLocal().slice(0, 10);
    const eventos = await filas(db, `${eventoSQL}
        WHERE EXISTS (
            SELECT 1 FROM reservacion_paquete_comida c
            WHERE c.reservacion_id = rs.reservacion_id
        ) AND (
            (rs.estado IN ('Reservada', 'En uso') AND rs.fin >= ?)
            OR p.estado IN ('Enviado', 'Orden tomada', 'Listo para entregar')
            OR (p.id IS NOT NULL AND rs.fin >= DATE_SUB(?, INTERVAL 7 DAY))
        )
        ORDER BY rs.inicio, rs.id
    `, [hoy, hoy]);
    if (!eventos.length) return [];

    const comida = await filas(db, `
        SELECT c.reservacion_id, c.producto_id, c.cantidad,
               pr.nombre, tp.codigo AS tipo_producto, pr.activo, pr.disponible
        FROM reservacion_paquete_comida c
        JOIN producto pr ON pr.id = c.producto_id
        JOIN tipo_producto tp ON tp.id = pr.tipo_producto_id
        WHERE c.reservacion_id IN (?) ORDER BY pr.nombre
    `, [eventos.map(e => e.reservacion_id)]);
    const ids = eventos.filter(e => e.pedido_id).map(e => e.pedido_id);
    const detalles = ids.length ? await filas(db, `
        SELECT d.pedido_id, d.cantidad, d.nombre_producto_historico AS nombre,
               tp.codigo AS tipo_producto
        FROM detalle_pedido d
        JOIN producto pr ON pr.id = d.producto_id
        JOIN tipo_producto tp ON tp.id = pr.tipo_producto_id
        WHERE d.pedido_id IN (?) ORDER BY d.id
    `, [ids]) : [];

    const ahora = ahoraLocal();
    return eventos.map(e => ({
        ...e,
        comida: e.pedido_id ? detalles.filter(d => d.pedido_id === e.pedido_id)
            : comida.filter(d => d.reservacion_id === e.reservacion_id),
        puedeEnviar: !e.pedido_id && ['Reservada', 'En uso'].includes(e.estado_evento)
            && e.inicio.slice(0, 10) <= ahora.slice(0, 10) && e.fin > ahora
    }));
}

// Bloquear primero la operación, igual que cancelaciones y reagendaciones.
async function bloquearEvento(conn, id) {
    exigir(idValido(id), 'Evento inválido.', 400);
    const [ref] = await filas(conn, `${eventoSQL} WHERE rs.id = ?`, [id]);
    exigir(ref, 'No se encontró el evento.', 404);
    await filas(conn, 'SELECT id FROM operacion WHERE id = ? FOR UPDATE', [ref.operacion_id]);
    await filas(conn, 'SELECT id FROM reservacion_salon WHERE id = ? FOR UPDATE', [id]);
    const [e] = await filas(conn, `${eventoSQL} WHERE rs.id = ?`, [id]);
    exigir(e && ['Reservada', 'En uso'].includes(e.estado_evento), 'El evento ya no está activo.');
    return e;
}

// 2. Enviar lo contratado, sin crear otra operación ni otro cobro.
async function enviar(id, usuario) {
    exigir(idValido(usuario), 'Usuario inválido.', 403);
    return transaccion(async conn => {
        const e = await bloquearEvento(conn, id);
        exigir(!e.pedido_id, 'Este evento ya tiene comanda.');
        const ahora = ahoraLocal();
        exigir(e.inicio.slice(0, 10) <= ahora.slice(0, 10) && e.fin > ahora,
            'Solo puedes enviar comida el día del evento, antes de que termine.');
        const contratados = await filas(conn, `
            SELECT producto_id, cantidad FROM reservacion_paquete_comida
            WHERE reservacion_id = ? ORDER BY producto_id
        `, [e.reservacion_id]);
        exigir(contratados.length, 'No hay alimentos contratados.');
        const ids = contratados.map(x => x.producto_id);
        await filas(conn, 'SELECT id FROM producto WHERE id IN (?) ORDER BY id FOR UPDATE', [ids]);
        const productos = await filas(conn, `
            SELECT pr.id, pr.nombre, pr.activo, pr.disponible, tp.codigo AS tipo_producto,
                   pei.item_inventario_id AS item_id, pei.cantidad_unidad,
                   ii.activo AS item_activo, um.codigo AS unidad
            FROM producto pr
            JOIN tipo_producto tp ON tp.id = pr.tipo_producto_id
            LEFT JOIN producto_empaquetado_inventario pei ON pei.producto_id = pr.id
            LEFT JOIN item_inventario ii ON ii.id = pei.item_inventario_id
            LEFT JOIN unidad_medida um ON um.id = ii.unidad_medida_id
            WHERE pr.id IN (?) ORDER BY pr.id
        `, [ids]);
        const lineas = contratados.map(c => {
            const p = productos.find(x => Number(x.id) === Number(c.producto_id));
            exigir(p && Number(p.activo), 'Un producto contratado está desactivado. Revisa el catálogo.');
            exigir(Number.isSafeInteger(Number(c.cantidad)) && Number(c.cantidad) > 0, 'Cantidad contratada inválida.');
            exigir(['PREPARADO', 'EMPAQUETADO'].includes(p.tipo_producto), 'Tipo de producto inválido.');
            if (p.tipo_producto === 'PREPARADO') {
                exigir(Number(p.disponible) === 1, `Platillo agotado: ${p.nombre}.`);
            } else {
                exigir(p.item_id && Number(p.item_activo) === 1 && p.unidad === 'pieza'
                    && Number(p.cantidad_unidad) === 1, `Revisa el inventario de ${p.nombre}.`);
            }
            return { producto: p, item: { cantidad: Number(c.cantidad) } };
        });
        await Inventario.bloquearArticulos(conn, lineas.filter(l => l.producto.tipo_producto === 'EMPAQUETADO')
            .map(l => l.producto.item_id));
        const estado = lineas.some(l => l.producto.tipo_producto === 'PREPARADO') ? 'Enviado' : 'Listo para entregar';
        const pedido = await filas(conn, `
            INSERT INTO pedido (servicio_contratado_id, usuario_id, reservacion_id,
                tipo_entrega, nombre_referencia, estado, nota)
            VALUES (?, ?, ?, 'EVENTO', ?, ?, 'Comida contratada en el salón')
        `, [e.servicio_contratado_id, usuario, e.reservacion_id, e.salon.slice(0, 120), estado]);
        for (const linea of lineas) {
            // El precio ya está en la tarifa acordada del salón.
            const detalle = await filas(conn, `
                INSERT INTO detalle_pedido (pedido_id, producto_id, nombre_producto_historico,
                    cantidad, precio_unitario)
                VALUES (?, ?, ?, ?, 0)
            `, [pedido.insertId, linea.producto.id, linea.producto.nombre, linea.item.cantidad]);
            if (linea.producto.tipo_producto === 'EMPAQUETADO') {
                await Inventario.reservar(conn, detalle.insertId, linea);
            }
        }
        return pedido.insertId;
    });
}

// 3. Preparación y entrega
async function avanzar(id, usuario, accion) {
    exigir(idValido(usuario), 'Usuario inválido.', 403);
    const pasos = {
        tomar: ['Enviado', 'Orden tomada'],
        listo: ['Orden tomada', 'Listo para entregar'],
        entregar: ['Listo para entregar', 'Entregado']
    };
    exigir(Object.hasOwn(pasos, accion), 'Acción inválida.', 400);
    return transaccion(async conn => {
        const e = await bloquearEvento(conn, id);
        exigir(e.pedido_id, 'Primero envía la comanda.');
        const [p] = await filas(conn, 'SELECT estado FROM pedido WHERE id = ? FOR UPDATE', [e.pedido_id]);
        const [anterior, siguiente] = pasos[accion];
        exigir(p && p.estado === anterior, 'La comanda cambió. Actualiza la agenda.');
        if (accion === 'entregar') await Inventario.consumir(conn, e.pedido_id, usuario);
        await filas(conn, `UPDATE pedido SET estado = ?,
            fecha_entrega = CASE WHEN ? = 'Entregado' THEN NOW() ELSE fecha_entrega END
            WHERE id = ?`, [siguiente, siguiente, e.pedido_id]);
    });
}

module.exports = { listar, enviar, avanzar, ahoraLocal };
