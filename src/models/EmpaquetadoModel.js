'use strict';
const db = require('../Database/db').promise();


// Generar un error personalizado con su código de estado HTTP.
function error(mensaje, status = 400) {
    return Object.assign(new Error(mensaje), { status });
}


// Validar que un identificador sea un número entero positivo.
function idValido(valor) {
    return (
        /^\d+$/.test(String(valor)) &&
        Number.isSafeInteger(Number(valor)) &&
        Number(valor) > 0 &&
        Number(valor) <= 2147483647
    );
}


// Validar campos de texto, longitud y obligatoriedad.
function texto(valor, max, obligatorio = false) {

    if (valor == null && !obligatorio) {
        return null;
    }

    if (
        typeof valor !== 'string' ||
        valor.trim().length > max ||
        (obligatorio && !valor.trim())
    ) {
        throw error('Revisa los campos de texto.');
    }

    return valor.trim() || null;
}


// Validar importes monetarios con un máximo de dos decimales.
function dinero(valor) {

    if (
        typeof valor !== 'string' ||
        !/^\d{1,10}(\.\d{1,2})?$/.test(valor)
    ) {
        throw error(
            'Introduce un importe válido con hasta dos decimales.'
        );
    }

    return valor;
}


// Validar los datos generales del producto empaquetado.
function validarProducto(datos) {

    const categoria = datos.categoria_id || null;

    // Validar la categoría seleccionada.
    if (categoria !== null && !idValido(categoria)) {
        throw error('Categoría inválida.');
    }

    // Convertir los menús seleccionados en un arreglo.
    const ids = datos.menu_ids == null
        ? []
        : Array.isArray(datos.menu_ids)
            ? datos.menu_ids
            : [datos.menu_ids];

    // Validar los identificadores de los menús.
    if (
        ids.length > 500 ||
        ids.some(id => !idValido(id))
    ) {
        throw error('Menús inválidos.');
    }

    // Retornar los datos validados del producto.
    return {
        nombre: texto(datos.nombre, 120, true),
        descripcion: texto(datos.descripcion, 5000),
        precio: dinero(datos.precio_base),
        categoria,
        menus: [...new Set(ids.map(Number))],
        imagen: datos.imagen_url || null
    };
}


// Validar los datos de una entrada de inventario.
function validarEntrada(datos, opcional = false) {

    const campos = [
        'cantidad',
        'costo_unitario',
        'codigo_lote',
        'fecha_caducidad'
    ];

    // Permitir registrar productos sin existencias iniciales.
    if (
        opcional &&
        campos.every(c => datos[c] == null || datos[c] === '')
    ) {
        return null;
    }

    // Validar que la cantidad sea un número entero positivo.
    if (
        typeof datos.cantidad !== 'string' ||
        !/^\d{1,9}$/.test(datos.cantidad) ||
        Number(datos.cantidad) <= 0
    ) {
        throw error(
            'La entrada debe contener un número entero positivo de piezas.'
        );
    }

    // Validar la fecha de caducidad, cuando se proporciona.
    const fecha = texto(datos.fecha_caducidad, 10);

    if (fecha) {

        const d = new Date(`${fecha}T00:00:00Z`);

        if (
            !/^\d{4}-\d{2}-\d{2}$/.test(fecha) ||
            !Number.isFinite(d.getTime()) ||
            d.toISOString().slice(0, 10) !== fecha ||
            fecha < '1000-01-01'
        ) {
            throw error('Fecha de caducidad inválida.');
        }
    }

    // Retornar los datos validados de la entrada.
    return {
        cantidad: datos.cantidad,
        costo: dinero(datos.costo_unitario),
        lote: texto(datos.codigo_lote, 80),
        fecha
    };
}


// Ejecutar varias operaciones SQL como una sola transacción.
async function transaccion(fn) {

    const conn = await db.getConnection();

    try {

        await conn.beginTransaction();

        const r = await fn(conn);

        await conn.commit();

        return r;

    } catch (e) {

        // Revertir las operaciones si ocurre algún error.
        await conn.rollback();

        throw e;

    } finally {

        // Liberar la conexión utilizada.
        conn.release();
    }
}



// Obtener las categorías y los menús disponibles.
async function catalogos() {

    const [[categorias], [menus]] = await Promise.all([

        db.query(`
            SELECT
                id,
                nombre
            FROM categoria
            ORDER BY nombre
        `),

        db.query(`
            SELECT
                id,
                nombre,
                activo
            FROM menu
            ORDER BY nombre
        `)

    ]);

    return {
        categorias,
        menus
    };
}


// Obtener los productos empaquetados, sus existencias y menús.
async function listar() {

    const [productos] = await db.query(`
        SELECT
            p.id,
            p.nombre,
            p.descripcion,
            p.precio_base,
            p.categoria_id,
            p.imagen_url,
            p.activo,
            p.favorito,

            c.nombre AS categoria_nombre,

            ii.id AS item_id,
            ii.nombre AS item_nombre,
            ii.activo AS item_activo,

            um.codigo AS unidad,

            pei.cantidad_unidad,

            COALESCE(e.disponible, 0) AS cantidad_disponible

        FROM producto p

        JOIN tipo_producto tp
            ON tp.id = p.tipo_producto_id
            AND tp.codigo = 'EMPAQUETADO'

        LEFT JOIN categoria c
            ON c.id = p.categoria_id

        LEFT JOIN producto_empaquetado_inventario pei
            ON pei.producto_id = p.id

        LEFT JOIN item_inventario ii
            ON ii.id = pei.item_inventario_id

        LEFT JOIN unidad_medida um
            ON um.id = ii.unidad_medida_id

        LEFT JOIN (
            SELECT
                item_inventario_id,
                SUM(disponible) AS disponible

            FROM v_existencia_lote

            WHERE caducado = 0

            GROUP BY item_inventario_id
        ) e
            ON e.item_inventario_id = ii.id

        ORDER BY p.nombre, p.id
    `);


    // Si no existen productos, retornar el arreglo vacío.
    if (!productos.length) {
        return productos;
    }


    // Obtener las relaciones entre productos y menús.
    const [relaciones] = await db.query(`
        SELECT
            producto_id,
            menu_id

        FROM menu_producto

        WHERE producto_id IN (?)
    `, [
        productos.map(p => p.id)
    ]);


    // Crear un mapa de productos con sus menús asociados.
    const mapa = new Map(
        productos.map(p => [
            p.id,
            {
                ...p,
                menu_ids: []
            }
        ])
    );


    // Agregar los identificadores de los menús correspondientes.
    for (const r of relaciones) {
        mapa.get(r.producto_id).menu_ids.push(r.menu_id);
    }

    return [...mapa.values()];
}



// Buscar un empaquetado y bloquear los registros seleccionados
// durante una transacción.
async function buscarBloqueado(conn, id) {

    if (!idValido(id)) {
        throw error('ID inválido.');
    }

    const [[p]] = await conn.query(`
        SELECT
            p.id,
            p.activo,

            pei.item_inventario_id AS item_id,
            pei.cantidad_unidad,

            ii.activo AS item_activo,

            um.codigo AS unidad

        FROM producto p

        JOIN tipo_producto tp
            ON tp.id = p.tipo_producto_id
            AND tp.codigo = 'EMPAQUETADO'

        LEFT JOIN producto_empaquetado_inventario pei
            ON pei.producto_id = p.id

        LEFT JOIN item_inventario ii
            ON ii.id = pei.item_inventario_id

        LEFT JOIN unidad_medida um
            ON um.id = ii.unidad_medida_id

        WHERE p.id = ?

        FOR UPDATE
    `, [id]);


    if (!p) {
        throw error(
            'Producto empaquetado no encontrado.',
            404
        );
    }

    return p;
}


// Crear un lote de inventario y registrar su movimiento de entrada.
async function insertarEntrada(conn, item, usuario, entrada) {

    // Validar el identificador del empleado responsable.
    if (!idValido(usuario)) {
        throw error('Usuario inválido.', 403);
    }

    // Verificar que el producto no se encuentre caducado.
    if (entrada.fecha) {

        const [[fila]] = await conn.query(`
            SELECT ? < CURRENT_DATE() AS vencido
        `, [entrada.fecha]);

        if (fila.vencido) {
            throw error(
                'No se pueden ingresar productos ya caducados.'
            );
        }
    }


    // Registrar el nuevo lote de inventario.
    const [lote] = await conn.query(`
        INSERT INTO lote_inventario (
            item_inventario_id,
            codigo_lote,
            fecha_ingreso,
            fecha_caducidad,
            costo_unitario
        )
        VALUES (?, ?, CURRENT_DATE(), ?, ?)
    `, [
        item,
        entrada.lote,
        entrada.fecha,
        entrada.costo
    ]);


    // Registrar el movimiento de entrada correspondiente.
    await conn.query(`
        INSERT INTO movimiento_inventario (
            lote_inventario_id,
            usuario_id,
            tipo,
            cantidad,
            observaciones
        )
        VALUES (
            ?,
            ?,
            'ENTRADA',
            ?,
            'Entrada de productos empaquetados'
        )
    `, [
        lote.insertId,
        usuario,
        entrada.cantidad
    ]);
}


// Registrar un producto nuevo o actualizar uno existente.

async function guardar(datos, usuario, id = null) {

    // Validar los datos generales.
    const p = validarProducto(datos);

    // Las existencias iniciales solo se registran al crear.
    const entrada = id === null
        ? validarEntrada(datos, true)
        : null;


    return transaccion(async conn => {


        if (p.categoria) {

            const [[c]] = await conn.query(`
                SELECT id
                FROM categoria
                WHERE id = ?
            `, [p.categoria]);

            if (!c) {
                throw error('La categoría no existe.');
            }
        }



        if (p.menus.length) {

            const [m] = await conn.query(`
                SELECT id
                FROM menu
                WHERE id IN (?)
            `, [p.menus]);

            if (m.length !== p.menus.length) {
                throw error('Algún menú no existe.');
            }
        }


        let productoId = id;


        if (id === null) {

            // Obtener el tipo de producto EMPAQUETADO.
            const [[tipo]] = await conn.query(`
                SELECT id
                FROM tipo_producto
                WHERE codigo = 'EMPAQUETADO'
            `);


            // Obtener la unidad de medida pieza.
            const [[unidad]] = await conn.query(`
                SELECT id
                FROM unidad_medida
                WHERE codigo = 'pieza'
            `);


            // Verificar que existan los catálogos necesarios.
            if (!tipo || !unidad) {
                throw error(
                    'Falta EMPAQUETADO o pieza en los catálogos de la base.'
                );
            }


            // Registrar el artículo correspondiente en inventario.
            const [item] = await conn.query(`
                INSERT INTO item_inventario (
                    nombre,
                    unidad_medida_id,
                    activo,
                    maneja_caducidad
                )
                VALUES (?, ?, 1, 1)
            `, [
                p.nombre,
                unidad.id
            ]);


            // Registrar el nuevo producto empaquetado.
            const [prod] = await conn.query(`
                INSERT INTO producto (
                    nombre,
                    descripcion,
                    precio_base,
                    tipo_producto_id,
                    categoria_id,
                    imagen_url
                )
                VALUES (?, ?, ?, ?, ?, ?)
            `, [
                p.nombre,
                p.descripcion,
                p.precio,
                tipo.id,
                p.categoria,
                p.imagen
            ]);


            // Recuperar el identificador del producto creado.
            productoId = prod.insertId;


            // Relacionar el producto con su artículo de inventario.
            // Una unidad vendida equivale a una pieza de inventario.
            await conn.query(`
                INSERT INTO producto_empaquetado_inventario (
                    producto_id,
                    item_inventario_id,
                    cantidad_unidad
                )
                VALUES (?, ?, 1)
            `, [
                productoId,
                item.insertId
            ]);


            // Registrar las existencias iniciales, si se proporcionaron.
            if (entrada) {

                await insertarEntrada(
                    conn,
                    item.insertId,
                    usuario,
                    entrada
                );
            }



        } else {

            // Verificar que el producto exista y sea empaquetado.
            await buscarBloqueado(conn, id);


            // El nombre del insumo se conserva porque puede
            // estar referenciado por otros productos o recetas.

            await conn.query(`
                UPDATE producto

                SET
                    nombre = ?,
                    descripcion = ?,
                    precio_base = ?,
                    categoria_id = ?,
                    imagen_url = COALESCE(?, imagen_url)

                WHERE id = ?
            `, [
                p.nombre,
                p.descripcion,
                p.precio,
                p.categoria,
                p.imagen,
                id
            ]);


            // Eliminar las relaciones anteriores con los menús.
            await conn.query(`
                DELETE FROM menu_producto
                WHERE producto_id = ?
            `, [id]);
        }



        for (const menu of p.menus) {

            await conn.query(`
                INSERT INTO menu_producto (
                    menu_id,
                    producto_id
                )
                VALUES (?, ?)
            `, [
                menu,
                productoId
            ]);
        }


        return productoId;
    });
}



// Agregar existencias a un producto empaquetado existente.
async function registrarEntrada(id, usuario, datos) {

    // Validar los datos de la entrada.
    const entrada = validarEntrada(datos);


    return transaccion(async conn => {

        // Consultar y bloquear el producto.
        const p = await buscarBloqueado(conn, id);


        // Validar la relación con el inventario.
        if (
            !p.item_id ||
            p.unidad !== 'pieza' ||
            Number(p.cantidad_unidad) !== 1
        ) {
            throw error(
                'El producto necesita una relación de inventario de una pieza por unidad vendida.'
            );
        }


        // Verificar que el producto y su insumo estén activos.
        if (
            !Number(p.activo) ||
            !Number(p.item_activo)
        ) {
            throw error(
                'Activa el producto y su insumo antes de ingresar existencias.'
            );
        }


        // Registrar el nuevo lote y su movimiento de entrada.
        await insertarEntrada(
            conn,
            p.item_id,
            usuario,
            entrada
        );
    });
}


// Cambiar el estado activo o favorito de un producto.
//
// activo:
//     1 = Producto activo.
//     0 = Producto desactivado.
//
// favorito:
//     1 = Producto favorito.
//     0 = Producto no favorito.
async function cambiarBandera(id, campo, valor) {

    // Validar los parámetros y limitar las columnas modificables.
    if (
        !idValido(id) ||
        !['activo', 'favorito'].includes(campo) ||
        !['0', '1'].includes(valor)
    ) {
        throw error('Parámetros inválidos.');
    }


    // Actualizar únicamente productos de tipo EMPAQUETADO.
    const [r] = await db.query(`
        UPDATE producto p

        JOIN tipo_producto tp
            ON tp.id = p.tipo_producto_id
            AND tp.codigo = 'EMPAQUETADO'

        SET p.${campo} = ?

        WHERE p.id = ?
    `, [
        Number(valor),
        id
    ]);


    // Verificar que exista el producto solicitado.
    if (!r.affectedRows) {
        throw error(
            'Producto empaquetado no encontrado.',
            404
        );
    }
}


module.exports = {
    listar,
    catalogos,
    guardar,
    registrarEntrada,
    cambiarBandera
};