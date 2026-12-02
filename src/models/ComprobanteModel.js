'use strict';

const db = require('../Database/db').promise();

function error(mensaje, status = 400) {
    return Object.assign(new Error(mensaje), { status });
}

// 1. Compras del restaurante

// Por ahora solo se emiten tickets de ventas independientes de restaurante.
const compras = `
    FROM pedido p
    JOIN servicio_contratado sc ON sc.id = p.servicio_contratado_id
    JOIN area_servicio a ON a.id = sc.area_servicio_id
    JOIN usuarios u ON u.id = p.usuario_id
    JOIN v_total_pedido v ON v.pedido_id = p.id
    JOIN (
        SELECT pa.servicio_contratado_id, SUM(pa.importe) AS pagado,
               MAX(pg.fecha) AS fecha_pago
        FROM pago_aplicacion pa
        JOIN pago pg ON pg.id = pa.pago_id
        GROUP BY pa.servicio_contratado_id
    ) pagos ON pagos.servicio_contratado_id = sc.id
    LEFT JOIN comprobante c ON c.id = (
        SELECT co.id FROM comprobante co
        WHERE co.operacion_id = sc.operacion_id AND co.tipo = 'TICKET'
        ORDER BY co.id LIMIT 1
    )
    WHERE a.codigo = 'RESTAURANTE'
        AND p.reservacion_id IS NULL
        AND p.tipo_entrega IN ('EN_LOCAL', 'PARA_LLEVAR')
        AND NOT EXISTS (
            SELECT 1 FROM servicio_contratado otro
            WHERE otro.operacion_id = sc.operacion_id AND otro.id <> sc.id
        )
        AND pagos.pagado > 0
        AND pagos.pagado >= ROUND(v.total, 2)
`;

const campos = `
    SELECT p.id, p.usuario_id, p.estado, p.tipo_entrega,
           p.nombre_referencia, sc.operacion_id, u.nombre AS cajero,
           v.total, pagos.pagado, pagos.fecha_pago,
           c.folio, c.emitido_en
`;

function acceso(usuario) {
    if (!Number.isSafeInteger(Number(usuario?.id)) || Number(usuario.id) <= 0) {
        throw error('Usuario inválido.', 403);
    }

    const roles = usuario.roles || [];
    if (roles.includes('Administrador') || roles.includes('Cajero restaurante')) {
        return { sql: '', valores: [] };
    }

    if (roles.includes('Cajero rentas')) {
        return { sql: ' AND p.usuario_id = ?', valores: [usuario.id] };
    }

    throw error('No tienes acceso a los tickets.', 403);
}

async function listar(usuario, busqueda = '') {
    const permiso = acceso(usuario);
    const termino = typeof busqueda === 'string' ? busqueda.trim() : '';

    if (termino.length > 60) {
        throw error('El folio es demasiado largo.');
    }

    const filtro = termino ? ' AND (c.folio = ? OR CAST(p.id AS CHAR) = ?)' : '';
    const valores = [...permiso.valores];

    if (termino) {
        valores.push(termino, termino);
    }

    const [filas] = await db.query(`
        ${campos}
        ${compras}
        ${permiso.sql}
        ${filtro}
        ORDER BY pagos.fecha_pago DESC, p.id DESC
        LIMIT 100
    `, valores);

    return filas;
}

async function buscarPedido(usuario, id, conn = db) {
    if (!/^\d+$/.test(String(id)) || !Number.isSafeInteger(Number(id)) || Number(id) <= 0) {
        throw error('Pedido inválido.');
    }

    const permiso = acceso(usuario);
    const [[fila]] = await conn.query(`
        ${campos}
        ${compras}
        ${permiso.sql}
        AND p.id = ?
    `, [...permiso.valores, id]);

    if (!fila) {
        throw error('No se encontró una compra pagada para este pedido.', 404);
    }

    return fila;
}

// 2. Folio del ticket

// Se llama con la operación ya bloqueada dentro de una transacción.
async function emitir(conn, pedidoId) {
    const [[compra]] = await conn.query(`
        ${campos}
        ${compras}
        AND p.id = ?
    `, [pedidoId]);

    if (!compra) return null;
    if (compra.folio) return compra.folio;

    const folio = `REST-${String(compra.operacion_id).padStart(8, '0')}`;

    await conn.query(`
        INSERT INTO comprobante (operacion_id, folio, tipo)
        VALUES (?, ?, 'TICKET')
    `, [compra.operacion_id, folio]);

    return folio;
}

// Para compras realizadas antes de incorporar los tickets.
async function emitirAnterior(usuario, pedidoId) {
    const conn = await db.getConnection();

    try {
        await conn.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
        await conn.beginTransaction();

        const compra = await buscarPedido(usuario, pedidoId, conn);
        await conn.query('SELECT id FROM operacion WHERE id = ? FOR UPDATE', [compra.operacion_id]);
        await buscarPedido(usuario, pedidoId, conn);

        const folio = await emitir(conn, pedidoId);
        if (!folio) throw error('La compra ya no cumple las condiciones del ticket.', 409);

        await conn.commit();
        return folio;
    } catch (e) {
        await conn.rollback();
        throw e;
    } finally {
        conn.release();
    }
}

async function consultar(usuario, id) {
    const compra = await buscarPedido(usuario, id);

    if (!compra.folio) {
        throw error('Primero debes emitir el ticket.', 409);
    }

    const [[fila]] = await db.query(`
        SELECT COALESCE(SUM(d.importe), 0) AS devuelto
        FROM devolucion d
        JOIN solicitud_devolucion sd ON sd.id = d.solicitud_devolucion_id
        JOIN servicio_contratado sc ON sc.id = sd.servicio_contratado_id
        WHERE sc.operacion_id = ?
    `, [compra.operacion_id]);

    return { ...compra, devuelto: fila.devuelto };
}

module.exports = { listar, buscarPedido, emitir, emitirAnterior, consultar };
