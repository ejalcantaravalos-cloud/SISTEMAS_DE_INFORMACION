'use strict';

const db = require('../Database/db').promise();

// Solo platillos activos; los empaquetados se controlan por inventario.
async function listar() {
    const [platillos] = await db.query(`
        SELECT p.id, p.nombre, p.imagen_url, p.disponible,
               c.nombre AS categoria
        FROM producto p
        JOIN tipo_producto tp
            ON tp.id = p.tipo_producto_id
        LEFT JOIN categoria c
            ON c.id = p.categoria_id
        WHERE p.activo = 1
            AND tp.codigo = 'PREPARADO'
        ORDER BY c.nombre, p.nombre, p.id
    `);

    return platillos;
}

async function cambiar(id, disponible) {
    if (!/^\d+$/.test(String(id)) || !Number.isSafeInteger(Number(id)) ||
        Number(id) < 1 || Number(id) > 2147483647 ||
        !['0', '1'].includes(disponible)) {
        throw Object.assign(new Error('Datos inválidos.'), { status: 400 });
    }

    const conn = await db.getConnection();

    try {
        await conn.beginTransaction();

        const [[platillo]] = await conn.query(`
            SELECT p.id
            FROM producto p
            JOIN tipo_producto tp ON tp.id = p.tipo_producto_id
            WHERE p.id = ?
                AND p.activo = 1
                AND tp.codigo = 'PREPARADO'
            FOR UPDATE
        `, [id]);

        if (!platillo) {
            throw Object.assign(new Error('Platillo no disponible para modificar.'), {
                status: 404
            });
        }

        // No se modifica activo, precio ni receta.
        await conn.query(`
            UPDATE producto
            SET disponible = ?
            WHERE id = ?
        `, [Number(disponible), id]);

        await conn.commit();
    } catch (error) {
        await conn.rollback();
        throw error;
    } finally {
        conn.release();
    }
}

module.exports = { listar, cambiar };
