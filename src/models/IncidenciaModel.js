'use strict';

const db = require('../Database/db').promise();

function exigir(condicion, mensaje, status = 409) {
    if (!condicion) throw Object.assign(new Error(mensaje), { status });
}

function idValido(id) {
    exigir(/^\d+$/.test(String(id)) && Number(id) > 0 &&
        Number(id) <= 2147483647, 'Identificador inválido.', 400);
    return Number(id);
}

function texto(valor, max = 500) {
    exigir(typeof valor === 'string' && valor.trim().length > 0 &&
        valor.trim().length <= max, 'Escribe un motivo válido.', 400);
    return valor.trim();
}

function centavos(valor) {
    const n = Math.round(Number(valor) * 100);
    exigir(Number.isSafeInteger(n), 'Importe inválido.');
    return n;
}

const pesos = n => (n / 100).toFixed(2);

async function filas(conn, sql, parametros = []) {
    const [resultado] = await conn.query(sql, parametros);
    return resultado;
}

async function transaccion(fn) {
    const conn = await db.getConnection();
    try {
        await conn.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
        await conn.beginTransaction();
        const resultado = await fn(conn);
        await conn.commit();
        return resultado;
    } catch (error) {
        await conn.rollback();
        throw error;
    } finally {
        conn.release();
    }
}

// Por ahora solo ventas independientes del restaurante.
const origen = `
    FROM pedido p
    JOIN servicio_contratado sc ON sc.id = p.servicio_contratado_id
    JOIN area_servicio a ON a.id = sc.area_servicio_id
    WHERE a.codigo = 'RESTAURANTE'
        AND p.reservacion_id IS NULL
        AND p.tipo_entrega IN ('EN_LOCAL', 'PARA_LLEVAR')
        AND NOT EXISTS (
            SELECT 1 FROM servicio_contratado otro
            WHERE otro.operacion_id = sc.operacion_id AND otro.id <> sc.id
        )
`;

const camposPedido = `
    SELECT p.id, p.estado, p.nombre_referencia, p.tipo_entrega,
           sc.id AS servicio_id, sc.operacion_id,
           (SELECT c.folio FROM comprobante c
            WHERE c.operacion_id = sc.operacion_id AND c.tipo = 'TICKET'
            ORDER BY c.id LIMIT 1) AS folio
`;

async function pedido(conn, id) {
    const [p] = await filas(conn, `${camposPedido} ${origen} AND p.id = ?`, [idValido(id)]);
    exigir(p, 'No se encontró una venta independiente de restaurante.', 404);
    return p;
}

async function bloquearPedido(conn, id) {
    const p = await pedido(conn, id);
    // Mismo orden de bloqueo que cobros y cancelaciones.
    await filas(conn, 'SELECT id FROM operacion WHERE id = ? FOR UPDATE', [p.operacion_id]);
    await filas(conn, 'SELECT id FROM pedido WHERE id = ? FOR UPDATE', [p.id]);
    await filas(conn, 'SELECT id FROM servicio_contratado WHERE id = ? FOR UPDATE', [p.servicio_id]);
    return pedido(conn, p.id);
}

// Precio por unidad tal como se vendió, incluyendo los extras.
const precio = `d.precio_unitario + COALESCE((
    SELECT SUM(di.porciones * di.precio_extra_unitario)
    FROM detalle_pedido_ingrediente di
    WHERE di.detalle_pedido_id = d.id AND di.accion = 'EXTRA'
), 0)`;

async function detalles(conn, id) {
    return filas(conn, `
        SELECT d.id, d.nombre_producto_historico AS nombre, d.cantidad,
               d.nota_cocina, tp.codigo AS tipo, (${precio}) AS precio,
               d.cantidad - COALESCE((
                   SELECT SUM(i.cantidad_afectada) FROM incidencia_pedido i
                   WHERE i.detalle_pedido_id = d.id AND NOT (
                       i.estado = 'RESUELTA' AND i.resolucion <=> 'SIN_COMPENSACION'
                   )
               ), 0) AS restantes
        FROM detalle_pedido d
        JOIN producto pr ON pr.id = d.producto_id
        JOIN tipo_producto tp ON tp.id = pr.tipo_producto_id
        WHERE d.pedido_id = ? ORDER BY d.id
    `, [id]);
}

async function incidencias(conn, id) {
    const lista = await filas(conn, `
        SELECT i.*, d.nombre_producto_historico AS nombre, d.nota_cocina,
               tp.codigo AS tipo, (${precio}) AS precio,
               sd.id AS solicitud_id, sd.estado AS estado_solicitud
        FROM incidencia_pedido i
        JOIN detalle_pedido d ON d.id = i.detalle_pedido_id
        JOIN producto pr ON pr.id = d.producto_id
        JOIN tipo_producto tp ON tp.id = pr.tipo_producto_id
        LEFT JOIN solicitud_devolucion sd ON sd.incidencia_pedido_id = i.id
        WHERE d.pedido_id = ? ORDER BY i.id DESC
    `, [id]);

    for (const i of lista) {
        i.ingredientes = await filas(conn, `
            SELECT nombre_ingrediente_historico AS nombre, accion, porciones
            FROM detalle_pedido_ingrediente
            WHERE detalle_pedido_id = ? AND accion IN ('QUITADO', 'EXTRA')
            ORDER BY id
        `, [i.detalle_pedido_id]);
    }
    return lista;
}

async function listar(busqueda, cocina = false, financiero = false, fechas, modo = 'pendientes') {
    const buscar = typeof busqueda === 'string' ? busqueda.trim() : '';
    exigir(buscar.length <= 60, 'Búsqueda demasiado larga.', 400);
    const filtro = cocina ? `AND p.estado = 'Entregado'` : financiero ? `AND (p.estado = 'Entregado' OR EXISTS (
        SELECT 1 FROM solicitud_devolucion sd WHERE sd.servicio_contratado_id = sc.id
    ))` : `AND p.estado = 'Entregado'`;
    const pendientes = `(SELECT COUNT(*) FROM incidencia_pedido i JOIN detalle_pedido d ON d.id = i.detalle_pedido_id
        WHERE d.pedido_id = p.id AND i.estado <> 'RESUELTA' ${cocina ? "AND i.resolucion = 'REPOSICION'" : ''})`;
    const solicitudes = financiero ? `(SELECT COUNT(*) FROM solicitud_devolucion sd WHERE sd.servicio_contratado_id = sc.id
        AND sd.estado IN ('SOLICITADA', 'APROBADA'))` : '0';
    const abierto = `(${pendientes} > 0 OR ${solicitudes} > 0)`;
    let condicion = '';
    let valores = [];
    if (buscar) {
        condicion = `AND (CAST(p.id AS CHAR) = ? OR EXISTS (
            SELECT 1 FROM comprobante c WHERE c.operacion_id = sc.operacion_id
            AND c.tipo = 'TICKET' AND c.folio = ?)) ${cocina ? `AND ${abierto}` : ''}`;
        valores = [buscar, buscar];
    } else if (modo === 'historial' && !cocina) {
        // El historial se organiza por el día en que se resolvió la queja.
        condicion = `AND EXISTS (
            SELECT 1 FROM incidencia_pedido i JOIN detalle_pedido d ON d.id = i.detalle_pedido_id
            WHERE d.pedido_id = p.id AND i.estado = 'RESUELTA'
            AND i.fecha_resolucion >= ? AND i.fecha_resolucion < ?
        )`;
        valores = [fechas.inicio, fechas.fin];
    } else {
        condicion = `AND ${abierto}`;
    }
    return filas(db, `
        ${camposPedido}, ${pendientes} AS pendientes, ${solicitudes} AS solicitudes
        ${origen} ${filtro} ${condicion}
        ORDER BY pendientes DESC, solicitudes DESC, p.id DESC
    `, valores);
}

// Cada panel muestra solo las tareas que le corresponden.
async function pendientesPanel(panel) {
    const filtros = {
        cocina: "i.resolucion = 'REPOSICION' AND i.estado = 'PENDIENTE'",
        mesero: "i.resolucion = 'REPOSICION' AND i.estado = 'EN_ATENCION'",
        supervision: "i.estado <> 'RESUELTA' AND (i.resolucion IS NULL OR i.resolucion = 'REPOSICION')"
    };

    exigir(Object.hasOwn(filtros, panel), 'Panel inválido.', 400);

    return filas(db, `
        SELECT p.id AS pedido_id, p.nombre_referencia, p.tipo_entrega,
               i.id AS incidencia_id, i.cantidad_afectada, i.estado,
               i.resolucion, d.nombre_producto_historico AS nombre
        FROM pedido p
        JOIN servicio_contratado sc ON sc.id = p.servicio_contratado_id
        JOIN area_servicio a ON a.id = sc.area_servicio_id
        JOIN detalle_pedido d ON d.pedido_id = p.id
        JOIN incidencia_pedido i ON i.detalle_pedido_id = d.id
        WHERE a.codigo = 'RESTAURANTE'
            AND p.reservacion_id IS NULL
            AND p.tipo_entrega IN ('EN_LOCAL', 'PARA_LLEVAR')
            AND p.estado = 'Entregado'
            AND NOT EXISTS (
                SELECT 1 FROM servicio_contratado otro
                WHERE otro.operacion_id = sc.operacion_id AND otro.id <> sc.id
            )
            AND (${filtros[panel]})
        ORDER BY i.fecha_registro ASC, i.id ASC
    `);
}

async function registrar(id, usuario, datos) {
    return transaccion(async conn => {
        const p = await bloquearPedido(conn, id);
        exigir(p.estado === 'Entregado', 'Solo se admiten quejas de pedidos entregados.');
        const detalleId = idValido(datos.detalle_id);
        const detalle = (await detalles(conn, p.id)).find(d => Number(d.id) === detalleId);
        const cantidad = idValido(datos.cantidad);
        exigir(detalle && cantidad <= Number(detalle.restantes), 'La cantidad supera las piezas sin incidencia.', 400);
        await filas(conn, `
            INSERT INTO incidencia_pedido (detalle_pedido_id, usuario_id, cantidad_afectada, motivo)
            VALUES (?, ?, ?, ?)
        `, [detalle.id, idValido(usuario), cantidad, texto(datos.motivo)]);
    });
}

async function bloquearIncidencia(conn, p, id) {
    const i = (await incidencias(conn, p.id)).find(r => Number(r.id) === idValido(id));
    exigir(i, 'No se encontró la incidencia.', 404);
    exigir(p.estado === 'Entregado' && i.estado !== 'RESUELTA', 'La incidencia ya fue atendida o el pedido cambió.');
    return i;
}

async function resolver(conn, i, usuario, resolucion, motivo) {
    await filas(conn, `
        UPDATE incidencia_pedido
        SET estado = 'RESUELTA', resolucion = ?, observaciones_resolucion = ?,
            fecha_resolucion = CURRENT_TIMESTAMP, usuario_resolucion_id = ?
        WHERE id = ?
    `, [resolucion, motivo, idValido(usuario), i.id]);
}

async function reposicion(id, incidenciaId, usuario, accion) {
    return transaccion(async conn => {
        const p = await bloquearPedido(conn, id);
        const i = await bloquearIncidencia(conn, p, incidenciaId);
        if (accion === 'solicitar') {
            exigir(!i.resolucion && i.estado === 'PENDIENTE' && i.tipo === 'PREPARADO', 'No se puede solicitar esta reposición.');
            await filas(conn, `UPDATE incidencia_pedido SET resolucion = 'REPOSICION' WHERE id = ?`, [i.id]);
        } else if (accion === 'lista') {
            exigir(i.resolucion === 'REPOSICION' && i.estado === 'PENDIENTE', 'La reposición no está pendiente.');
            await filas(conn, `UPDATE incidencia_pedido SET estado = 'EN_ATENCION',
                observaciones_resolucion = ? WHERE id = ?`, [`Preparación lista. Usuario #${idValido(usuario)}.`, i.id]);
        } else if (accion === 'entregar') {
            exigir(i.resolucion === 'REPOSICION' && i.estado === 'EN_ATENCION', 'La reposición todavía no está lista.');
            await resolver(conn, i, usuario, 'REPOSICION', `${i.observaciones_resolucion || ''} Entrega confirmada.`.trim());
        } else {
            exigir(false, 'Acción inválida.', 400);
        }
    });
}

async function cerrarSinCompensacion(id, incidenciaId, usuario, motivo) {
    return transaccion(async conn => {
        const p = await bloquearPedido(conn, id);
        const i = await bloquearIncidencia(conn, p, incidenciaId);
        exigir(!i.resolucion && !i.solicitud_id, 'Ya existe una resolución en trámite.');
        await resolver(conn, i, usuario, 'SIN_COMPENSACION', texto(motivo));
    });
}

// Los límites se calculan con los pagos aplicados, no con el dinero enviado por el formulario.
async function finanzas(conn, p) {
    const metodos = await filas(conn, `
        SELECT pg.metodo_pago_id AS id, mp.codigo, mp.nombre, SUM(pa.importe) AS pagado
        FROM pago_aplicacion pa JOIN pago pg ON pg.id = pa.pago_id
        JOIN metodo_pago mp ON mp.id = pg.metodo_pago_id
        WHERE pa.servicio_contratado_id = ? AND pg.operacion_id = ?
        GROUP BY pg.metodo_pago_id, mp.codigo, mp.nombre ORDER BY pg.metodo_pago_id
    `, [p.servicio_id, p.operacion_id]);
    const devoluciones = await filas(conn, `
        SELECT d.metodo_pago_id AS id, SUM(d.importe) AS devuelto
        FROM devolucion d JOIN solicitud_devolucion sd ON sd.id = d.solicitud_devolucion_id
        WHERE sd.servicio_contratado_id = ? GROUP BY d.metodo_pago_id
    `, [p.servicio_id]);
    const [total] = await filas(conn, 'SELECT total FROM v_total_pedido WHERE pedido_id = ?', [p.id]);
    const pagado = metodos.reduce((s, m) => s + centavos(m.pagado), 0);
    const devuelto = devoluciones.reduce((s, m) => s + centavos(m.devuelto), 0);
    for (const m of metodos) {
        m.disponible = Math.max(0, centavos(m.pagado) - centavos(devoluciones.find(d => Number(d.id) === Number(m.id))?.devuelto || 0));
    }
    return { pagado, devuelto, total: centavos(total?.total || 0), metodos };
}

async function solicitudes(conn, p, f) {
    const lista = await filas(conn, `
        SELECT sd.*, i.cantidad_afectada, i.estado AS estado_incidencia, i.resolucion AS resolucion_incidencia,
               d.nombre_producto_historico AS nombre,
               CASE WHEN d.id IS NOT NULL THEN (${precio}) END AS precio,
               COALESCE((SELECT SUM(dv.importe) FROM devolucion dv
                   WHERE dv.solicitud_devolucion_id = sd.id), 0) AS devuelto,
               EXISTS(SELECT 1 FROM cancelacion ca WHERE ca.id = sd.cancelacion_id
                   AND ca.servicio_contratado_id = sd.servicio_contratado_id) AS cancelacion_valida
        FROM solicitud_devolucion sd
        LEFT JOIN incidencia_pedido i ON i.id = sd.incidencia_pedido_id
        LEFT JOIN detalle_pedido d ON d.id = i.detalle_pedido_id AND d.pedido_id = ?
        WHERE sd.servicio_contratado_id = ? ORDER BY sd.id DESC
    `, [p.id, p.servicio_id]);
    return lista.map(s => ({ ...s,
        objetivo: s.incidencia_pedido_id && s.nombre ? centavos(s.precio) * Number(s.cantidad_afectada)
            : !s.incidencia_pedido_id && Number(s.cancelacion_valida) && p.estado === 'Cancelado' ? f.pagado : 0,
        realizado: centavos(s.devuelto)
    }));
}

function planDevolucion(s, f, lista) {
    if (s.incidencia_pedido_id) {
        exigir(s.estado_incidencia === 'EN_ATENCION' && s.resolucion_incidencia === 'DEVOLUCION',
            'La incidencia no está esperando una devolución.');
    }
    const restante = s.objetivo - s.realizado;
    const comprometido = lista.filter(x => Number(x.id) !== Number(s.id) && x.estado === 'APROBADA')
        .reduce((sum, x) => sum + Math.max(0, x.objetivo - x.realizado), 0);
    exigir(restante > 0 && restante <= f.pagado - f.devuelto - comprometido,
        'El importe supera el saldo disponible para devolver.');
    const plan = [];
    let pendiente = restante;
    for (const m of f.metodos) {
        if (!['EFECTIVO', 'TARJETA', 'TRANSFERENCIA'].includes(m.codigo)) continue;
        const cantidad = Math.min(pendiente, m.disponible);
        if (cantidad > 0) plan.push({ id: m.id, codigo: m.codigo, nombre: m.nombre, cantidad });
        pendiente -= cantidad;
    }
    exigir(pendiente === 0, 'No hay saldo suficiente en los métodos originales.');
    return plan;
}

const firmaPlan = plan => plan.map(m => `${m.id}:${m.cantidad}`).join(',');

async function solicitarDevolucion(id, incidenciaId, usuario) {
    return transaccion(async conn => {
        const p = await bloquearPedido(conn, id);
        const i = await bloquearIncidencia(conn, p, incidenciaId);
        exigir(!i.resolucion && !i.solicitud_id, 'Esta incidencia ya se está atendiendo.');
        const f = await finanzas(conn, p);
        exigir(p.folio && f.pagado >= f.total && f.pagado > 0,
            'La compra debe estar pagada y tener ticket para solicitar un reembolso.');
        const importe = centavos(i.precio) * Number(i.cantidad_afectada);
        const lista = await solicitudes(conn, p, f);
        const pendiente = lista.filter(s => ['SOLICITADA', 'APROBADA'].includes(s.estado))
            .reduce((sum, s) => sum + Math.max(0, s.objetivo - s.realizado), 0);
        exigir(importe > 0 && importe <= f.pagado - f.devuelto - pendiente,
            'No hay saldo suficiente para esta solicitud.');
        await filas(conn, `
            INSERT INTO solicitud_devolucion
                (servicio_contratado_id, incidencia_pedido_id, usuario_id, motivo, estado)
            VALUES (?, ?, ?, ?, 'SOLICITADA')
        `, [p.servicio_id, i.id, idValido(usuario), i.motivo]);
        await filas(conn, `UPDATE incidencia_pedido SET estado = 'EN_ATENCION',
            resolucion = 'DEVOLUCION' WHERE id = ?`, [i.id]);
    });
}

async function revisar(id, solicitudId, usuario, aprobar, motivo) {
    return transaccion(async conn => {
        const p = await bloquearPedido(conn, id);
        const f = await finanzas(conn, p);
        const lista = await solicitudes(conn, p, f);
        const s = lista.find(r => Number(r.id) === idValido(solicitudId));
        exigir(s && s.estado === 'SOLICITADA' && !s.realizado, 'La solicitud ya cambió.');
        if (aprobar) {
            if (s.incidencia_pedido_id) await bloquearIncidencia(conn, p, s.incidencia_pedido_id);
            planDevolucion(s, f, lista);
        }
        const nota = aprobar ? 'Aprobada' : `Rechazada: ${texto(motivo)}`;
        await filas(conn, `UPDATE solicitud_devolucion SET estado = ?,
            motivo = CONCAT(motivo, CHAR(10), ?, ' UTC: ', UTC_TIMESTAMP()) WHERE id = ?`,
        [aprobar ? 'APROBADA' : 'RECHAZADA', `${nota}. Usuario #${idValido(usuario)}.`, s.id]);
        if (s.incidencia_pedido_id && !aprobar) {
            const i = await bloquearIncidencia(conn, p, s.incidencia_pedido_id);
            await resolver(conn, i, usuario, 'SIN_COMPENSACION', nota);
        }
    });
}

async function devolver(id, solicitudId, usuario, datos) {
    return transaccion(async conn => {
        const p = await bloquearPedido(conn, id);
        const f = await finanzas(conn, p);
        const lista = await solicitudes(conn, p, f);
        const s = lista.find(r => Number(r.id) === idValido(solicitudId));
        exigir(s && s.estado === 'APROBADA', 'La solicitud no está aprobada o ya fue pagada.');
        const plan = planDevolucion(s, f, lista);
        exigir(datos.confirmar === '1' && datos.plan === firmaPlan(plan), 'Confirma el importe y los métodos actualizados.', 400);
        const referencia = typeof datos.referencia === 'string' ? datos.referencia.trim() : '';
        exigir(referencia.length <= 120 && (!plan.some(m => m.codigo !== 'EFECTIVO') || referencia),
            'Escribe la referencia del reembolso electrónico.', 400);
        const [turno] = await filas(conn, `
            SELECT t.id FROM turno_caja t JOIN caja c ON c.id = t.caja_id AND c.activo = 1
            WHERE t.usuario_id = ? AND t.cierre IS NULL ORDER BY t.id DESC LIMIT 1 FOR UPDATE
        `, [idValido(usuario)]);
        exigir(turno, 'Abre tu turno de caja antes de registrar la devolución.');
        const efectivo = plan.filter(m => m.codigo === 'EFECTIVO').reduce((sum, m) => sum + m.cantidad, 0);
        if (efectivo) {
            const [resumen] = await filas(conn, 'SELECT efectivo_esperado FROM v_resumen_turno_caja WHERE turno_caja_id = ?', [turno.id]);
            exigir(resumen && centavos(resumen.efectivo_esperado) >= efectivo, 'No hay suficiente efectivo esperado en el turno.');
        }
        for (const m of plan) {
            await filas(conn, `
                INSERT INTO devolucion (solicitud_devolucion_id, metodo_pago_id,
                    turno_caja_id, usuario_id, importe, referencia)
                VALUES (?, ?, ?, ?, ?, ?)
            `, [s.id, m.id, turno.id, usuario, pesos(m.cantidad), referencia || null]);
        }
        await filas(conn, `UPDATE solicitud_devolucion SET estado = 'CERRADA' WHERE id = ?`, [s.id]);
        if (s.incidencia_pedido_id) {
            const i = await bloquearIncidencia(conn, p, s.incidencia_pedido_id);
            await resolver(conn, i, usuario, 'DEVOLUCION', `Reembolso registrado: $${pesos(s.objetivo)}.`);
        }
    });
}

async function consultar(id, financiero, cocina) {
    const p = await pedido(db, id);
    if (!financiero) exigir(p.estado === 'Entregado', 'Pedido no disponible.', 404);
    const lista = await incidencias(db, p.id);
    const visibles = cocina ? lista.filter(i => i.resolucion === 'REPOSICION' && i.estado !== 'RESUELTA') : lista;
    if (cocina) exigir(visibles.length, 'No hay reposiciones pendientes para este pedido.', 404);
    const f = financiero ? await finanzas(db, p) : null;
    const solicitudesLista = financiero ? await solicitudes(db, p, f) : [];
    for (const s of solicitudesLista) {
        if (!['SOLICITADA', 'APROBADA'].includes(s.estado)) continue;
        try {
            s.plan = planDevolucion(s, f, solicitudesLista);
            s.firma = firmaPlan(s.plan);
        } catch (error) {
            s.bloqueo = error.message;
        }
    }
    return { p, incidencias: visibles, detalles: cocina ? [] : await detalles(db, p.id), f, solicitudes: solicitudesLista };
}

module.exports = { listar, consultar, pendientesPanel, registrar, reposicion, cerrarSinCompensacion,
    solicitarDevolucion, revisar, devolver };
