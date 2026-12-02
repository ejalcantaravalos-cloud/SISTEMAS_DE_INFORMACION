'use strict';

const Modelo = require('../models/EmpaquetadoModel');
const cloudinary = require('../Database/Cloudinary');
const Avisos = require('../utils/Avisos');

const ruta = '/admin/menu/empaquetados';


const mensajes = {
    creado: 'Producto empaquetado registrado correctamente.',
    actualizado: 'Cambios del producto guardados correctamente.',
    entrada: 'Entrada de inventario registrada correctamente.',
    estado_actualizado: 'Estado del producto actualizado correctamente.',
    favorito: 'Preferencia de favorito actualizada correctamente.',
    error_duplicado: 'Ya existe un artículo de inventario con ese nombre.'
};


function subirImagen(buffer) {
    return new Promise((resolve, reject) => {
        cloudinary.uploader.upload_stream(
            {
                folder: 'imagenesHelpingBee',
                resource_type: 'image'
            },
            (error, resultado) => error ? reject(error) : resolve(resultado)
        ).end(buffer);
    });
}

function fallo(res, error, id = null) {
    console.error('Empaquetados:', error);

    const codigos = {
        400: 'error_datos',
        404: 'error_no_encontrado',
        409: 'error_conflicto'
    };

    const codigo = error.code === 'ER_DUP_ENTRY'
        ? 'error_duplicado'
        : codigos[error.status] || 'error_operacion';

    // Conservar el formulario de edición después de un error.
    const editar = id ? `&editar=${encodeURIComponent(id)}` : '';

    return res.redirect(303, `${ruta}?aviso=${codigo}${editar}`);
}


exports.listar = async (req, res, next) => {
    try {
        const [productos, catalogos] = await Promise.all([
            Modelo.listar(),
            Modelo.catalogos()
        ]);

        const editar = productos.find(p =>
            String(p.id) === String(req.query.editar)
        ) || null;

        return res.render('adminEmpaquetados', {
            user: req.user,
            productos,
            ...catalogos,
            editar,
            ...Avisos.obtener(req, mensajes)
        });
    } catch (error) {
        return next(error);
    }
};

// ============================================================
// 4. CREATE / UPDATE - REGISTRAR Y EDITAR
// ============================================================

async function guardar(req, res, id = null) {
    let imagen;

    try {
        const datos = { ...req.body, imagen_url: null };

        if (req.file) {
            imagen = await subirImagen(req.file.buffer);
            datos.imagen_url = imagen.secure_url;
        }

        // Mostrar éxito solamente después de guardar en la BD.
        await Modelo.guardar(datos, req.user.id, id);

        return Avisos.exito(
            res,
            ruta,
            id === null ? 'creado' : 'actualizado'
        );
    } catch (error) {
        if (imagen?.public_id) {
            try {
                await cloudinary.uploader.destroy(imagen.public_id);
            } catch (err) {
                console.warn('No se pudo revertir la imagen:', err.message);
            }
        }

        return fallo(res, error, id);
    }
}

exports.crear = (req, res) => guardar(req, res);
exports.editar = (req, res) => guardar(req, res, req.params.id);

// ============================================================
// 5. ENTRADAS DE INVENTARIO
// ============================================================

exports.entrada = async (req, res) => {
    try {
        await Modelo.registrarEntrada(req.params.id, req.user.id, req.body);
        return Avisos.exito(res, ruta, 'entrada');
    } catch (error) {
        return fallo(res, error);
    }
};

// ============================================================
// 6. BAJA LÓGICA Y FAVORITOS
// ============================================================

exports.estado = async (req, res) => {
    try {
        await Modelo.cambiarBandera(req.params.id, 'activo', req.body.activo);
        return Avisos.exito(res, ruta, 'estado_actualizado');
    } catch (error) {
        return fallo(res, error);
    }
};

exports.destacar = async (req, res) => {
    try {
        await Modelo.cambiarBandera(req.params.id, 'favorito', req.body.favorito);
        return Avisos.exito(res, ruta, 'favorito');
    } catch (error) {
        return fallo(res, error);
    }
};
