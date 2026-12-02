'use strict';

// ============================================================
// 1. BLOQUEO Y RESERVA DE EXISTENCIAS (FEFO)
// ============================================================

function conflicto(mensaje) {
    return Object.assign(new Error(mensaje), { status: 409 });
}

// Llamar dentro de la transacción de la orden (READ COMMITTED).
// Todas las ventas bloquean los artículos en el mismo orden.
async function bloquearArticulos(conn, ids) {
    const ordenados = [...new Set(ids.map(Number))].sort((a, b) => a - b);

    for (const id of ordenados) {
        await conn.query(
            'SELECT id FROM item_inventario WHERE id = ? FOR UPDATE',
            [id]
        );
    }
}

async function reservar(conn, detalleId, linea) {
    let pendiente = linea.item.cantidad;
    const [lotes] = await conn.query(`
        SELECT e.lote_id, e.disponible
        FROM v_existencia_lote e
        WHERE e.item_inventario_id = ?
            AND e.caducado = 0
            AND e.disponible >= 1
        ORDER BY e.fecha_caducidad IS NULL,
            e.fecha_caducidad, e.lote_id
    `, [linea.producto.item_id]);

    for (const lote of lotes) {
        const cantidad = Math.min(pendiente, Math.floor(Number(lote.disponible)));
        if (cantidad <= 0) continue;

        await conn.query(`
            INSERT INTO reserva_inventario (
                detalle_pedido_id, lote_inventario_id, cantidad, estado
            ) VALUES (?, ?, ?, 'RESERVADA')
        `, [detalleId, lote.lote_id, cantidad]);

        pendiente -= cantidad;
        if (pendiente === 0) break;
    }

    if (pendiente > 0) {
        throw conflicto(`Existencias insuficientes de ${linea.producto.nombre}.`);
    }
}

// ============================================================
// 2. CONSUMO AL ENTREGAR (SIN DESCONTAR DOS VECES)
// ============================================================

async function consumir(conn, pedidoId, usuarioId) {
    const [detalles] = await conn.query(`
        SELECT d.id, d.cantidad
        FROM detalle_pedido d
        JOIN producto p ON p.id = d.producto_id
        JOIN tipo_producto tp ON tp.id = p.tipo_producto_id
        WHERE d.pedido_id = ? AND tp.codigo = 'EMPAQUETADO'
    `, [pedidoId]);

    if (!detalles.length) return;
    if (!Number.isSafeInteger(Number(usuarioId)) || Number(usuarioId) <= 0) {
        throw conflicto('No se identificó al empleado que entrega.');
    }

    const [reservas] = await conn.query(`
        SELECT r.id, r.detalle_pedido_id, r.lote_inventario_id,
            r.cantidad, l.item_inventario_id,
            (l.fecha_caducidad < CURRENT_DATE()) AS vencido
        FROM reserva_inventario r
        JOIN lote_inventario l ON l.id = r.lote_inventario_id
        WHERE r.detalle_pedido_id IN (?) AND r.estado = 'RESERVADA'
    `, [detalles.map(d => d.id)]);

    await bloquearArticulos(conn, reservas.map(r => r.item_inventario_id));

    for (const detalle of detalles) {
        const asignadas = reservas.filter(r => r.detalle_pedido_id === detalle.id);
        const cantidad = asignadas.reduce((total, r) => total + Number(r.cantidad), 0);
        if (cantidad !== Number(detalle.cantidad) || asignadas.some(r => Number(r.vencido))) {
            throw conflicto('La orden tiene reservas faltantes o caducadas. Revisa el inventario antes de entregar.');
        }
    }

    for (const reserva of reservas) {
        await conn.query(`
            INSERT INTO movimiento_inventario (
                lote_inventario_id, usuario_id, detalle_pedido_id,
                tipo, cantidad, observaciones
            ) VALUES (?, ?, ?, 'CONSUMO', ?, 'Entrega de empaquetados')
        `, [reserva.lote_inventario_id, usuarioId, reserva.detalle_pedido_id, reserva.cantidad]);

        await conn.query(`
            UPDATE reserva_inventario SET estado = 'CONSUMIDA'
            WHERE id = ?
        `, [reserva.id]);
    }
}

module.exports = { bloquearArticulos, reservar, consumir };
