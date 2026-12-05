
const RentaInflablesModel = require('../models/RentaInflablesModel');
const Contratos = require('../models/ContratoInflablesModel');
const cloudinary = require('../Database/Cloudinary');
const { randomUUID } = require('node:crypto');

function errorHttp(mensaje, status = 400) {
    const error = new Error(mensaje);
    error.status = status;
    return error;
}

function enteroPositivo(valor) {
    const numero = Number(valor);

    if (
        !Number.isSafeInteger(numero) ||
        numero < 1
    ) {
        throw errorHttp('Identificador inválido.');
    }

    return numero;
}

function dinero(valor, concepto = 'anticipo') {
    if (!/^\d+(?:\.\d{1,2})?$/.test(String(valor ?? ''))) {
        throw errorHttp(
            `Escribe un importe de ${concepto} válido (máximo dos decimales).`
        );
    }

    const numero = Number(valor);

    if (!Number.isFinite(numero) || numero < 0) {
        throw errorHttp(`Importe de ${concepto} inválido.`);
    }

    return numero;
}


// VALIDAR DATOS DE RESERVACIÓN
function validarFormulario(body, userId) {

    const texto = (valor, limite) =>
        typeof valor === 'string'
            ? valor.trim().slice(0, limite)
            : '';

    const cliente = texto(body.cliente, 120);
    const telefono = texto(body.telefono, 30);

    const direccion = texto(
        body.direccion_instalacion,
        300
    );

    const fecha = texto(body.fecha_evento, 10);
    const tipoLugar = texto(body.tipo_lugar, 30);

    if (!cliente || !telefono || !direccion) {
        throw errorHttp(
            'Nombre, teléfono y dirección de instalación son obligatorios.'
        );
    }

    if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) {
        throw errorHttp(
            'Selecciona la fecha del evento.'
        );
    }

    const hoy = new Date().toLocaleDateString(
        'sv-SE',
        { timeZone: 'America/Mexico_City' }
    );

    if (fecha < hoy) {
        throw errorHttp(
            'No se pueden reservar fechas pasadas.'
        );
    }

    if (body.dia_anterior === '1' && fecha === hoy) {
        throw errorHttp(
            'No puedes programar una instalación para ayer.'
        );
    }

    const tiposPermitidos = [
        'DOMICILIO',
        'SALON_CERRADO',
        'ESPACIO_ABIERTO',
        'OTRO'
    ];

    if (!tiposPermitidos.includes(tipoLugar)) {
        throw errorHttp(
            'Selecciona el tipo de lugar.'
        );
    }

    const invitadosTexto = String(
        body.numero_invitados ?? ''
    ).trim();

    const invitados = invitadosTexto === ''
        ? null
        : Number(invitadosTexto);

    if (
        invitados !== null &&
        (
            !Number.isSafeInteger(invitados) ||
            invitados <= 0
        )
    ) {
        throw errorHttp(
            'El número de invitados debe ser positivo.'
        );
    }

    const anticipo = dinero(body.anticipo ?? '0');
    const metodo = texto(body.metodo_pago, 30);

    if (
        anticipo > 0 &&
        !['EFECTIVO','TARJETA','TRANSFERENCIA'].includes(metodo)
    ) {
        throw errorHttp(
            'Selecciona el método de pago para el anticipo.'
        );
    }

    const email = texto(body.email, 150);

    if (
        email &&
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
    ) {
        throw errorHttp(
            'Correo electrónico inválido.'
        );
    }

    return {
        usuario_id: userId,

        inflable_id: enteroPositivo(
            body.inflable_id
        ),
        garantia_mostrada: dinero(body.garantia_mostrada, 'garantía'),

        cliente,
        telefono,
        email,

        nombre_evento: texto(
            body.nombre_evento,
            150
        ),

        tipo_evento: texto(body.tipo_evento, 80),
        numero_invitados: invitados,

        evento_con_menores:
            body.evento_con_menores === '1',

        fecha_evento: fecha,
        dia_anterior: body.dia_anterior === '1',

        direccion,

        referencias: texto(
            body.referencias_ubicacion,
            1000
        ),

        tipo_lugar: tipoLugar,

        observaciones: texto(
            body.observaciones,
            2000
        ),

        anticipo,
        metodo_pago: metodo,

        referencia_pago: texto(
            body.referencia_pago,
            120
        )
    };
}


// SUBIR CONTRATO FIRMADO A CLOUDINARY
function subirPDF(buffer, reservacionId) {
    return new Promise((resolve, reject) => {

        const stream = cloudinary.uploader.upload_stream(
            {
                folder: 'contratosHelpingBee',

                public_id:
                    `firma-${reservacionId}-${randomUUID()}.pdf`,

                resource_type: 'raw',
                type: 'authenticated'
            },

            (error, resultado) => {
                if (error) return reject(error);
                resolve(resultado);
            }
        );

        stream.end(buffer);
    });
}


class RentaInflablesController {

    static async registrarContacto(req, res, next) {
        try {
            const observaciones = typeof req.body.observaciones === 'string' ? req.body.observaciones.trim() : '';
            if (req.body.contactado !== '1' || observaciones.length > 1500) return res.status(400).send('Confirma el contacto y revisa las observaciones.');
            await RentaInflablesModel.registrarContacto(enteroPositivo(req.params.id), enteroPositivo(req.user?.id ?? req.user?.id_usuario), observaciones);
            return res.redirect('/admin/inflables/caja?ok=contacto');
        } catch (error) {
            if (error.status) return res.status(error.status).send(error.message);
            return next(error);
        }
    }

    static async confirmarReparacion(req, res, next) {
        try {
            await RentaInflablesModel.confirmarReparacion(enteroPositivo(req.params.id), enteroPositivo(req.user?.id ?? req.user?.id_usuario));
            return res.redirect('/admin/inflables/caja?ok=incidencia');
        } catch (error) {
            if (error.status) return res.status(error.status).send(error.message);
            return next(error);
        }
    }

    // MOSTRAR PANTALLA PRINCIPAL
    static async inicio(req, res) {
        try {
            const inflables =
                await RentaInflablesModel.catalogo();

            const cargosRevision = await RentaInflablesModel.cargosRevision();
            const incidencias = await RentaInflablesModel.incidenciasPendientes();

            const aviso =
                req.query.ok === 'reserva'
                    ? 'Reservación registrada correctamente.'
                    : req.query.ok === 'contrato'
                        ? 'Contrato firmado guardado correctamente.'
                        : req.query.ok === 'incidencia' ? 'Incidencia resuelta.' : req.query.ok === 'contacto' ? 'Contacto registrado.' : null;

            return res.render('vistaCajeroInflable', {
                user: req.user,
                inflables,
                cargosRevision,
                incidencias,
                aviso
            });

        } catch (error) {
            console.error(
                'Error al abrir caja inflables:',
                error
            );

            return res.status(500).send(
                'No se pudo cargar la caja de inflables.'
            );
        }
    }


    // CONSULTAR EVENTOS DEL CALENDARIO
    static async eventos(req, res) {
        try {
            const filas =
                await RentaInflablesModel.reservasDelMes(
                    req.query.mes
                );

            return res.json(filas);

        } catch (error) {
            console.error(
                'Error al consultar calendario:',
                error
            );

            return res.status(error.status || 500).json({
                error: error.message
            });
        }
    }


    // COMPROBAR FECHA DISPONIBLE
    static async disponibilidad(req, res) {
        try {
            const resultado =
                await RentaInflablesModel.disponibilidad(
                    enteroPositivo(req.query.inflable_id),
                    req.query.fecha_evento,
                    req.query.dia_anterior === '1'
                );

            return res.json(resultado);

        } catch (error) {
            console.error(
                'Error al consultar disponibilidad:',
                error
            );

            return res.status(error.status || 500).json({
                error: error.message
            });
        }
    }


    // CREAR RESERVACIÓN
    static async reservar(req, res) {
        try {
            const userId = enteroPositivo(
                req.user?.id ?? req.user?.id_usuario
            );

            const datos = validarFormulario(
                req.body || {},
                userId
            );

            const id =
                await RentaInflablesModel.reservar(datos);

            console.log(
                'Reservación de inflable creada:',
                id
            );

            return res.redirect(
                `/admin/inflables/caja/reservaciones/${id}/contratos?ok=reserva`
            );

        } catch (error) {
            console.error(
                'Error al reservar inflable:',
                error
            );

            return res.status(error.status || 500).send(
                error.status
                    ? error.message
                    : 'No se pudo registrar la reservación.'
            );
        }
    }


    // Consultar las versiones sin cambiar el contrato.
    static async contratos(req, res, next) {
        try {
            const id = enteroPositivo(req.params.id);
            const datos = await Contratos.consultar(id);
            return res.render('ContratoInflables', { ...datos, user: req.user, aviso: req.query.ok === 'firma' ? 'Contrato firmado registrado.' : req.query.ok === 'reserva' ? 'Reservación registrada correctamente. Ya puedes generar el contrato.' : null });
        } catch (error) {
            if (error.status) return res.status(error.status).send(error.message);
            return next(error);
        }
    }

    static async generarContrato(req, res, next) {
        try {
            const id = enteroPositivo(req.params.id);
            await Contratos.generar(id, enteroPositivo(req.user?.id ?? req.user?.id_usuario));
            return res.redirect(`/admin/inflables/caja/reservaciones/${id}/contratos`);
        } catch (error) {
            if (error.status) return res.status(error.status).send(error.message);
            return next(error);
        }
    }

    static async descargarContrato(req, res, next) {
        try {
            const id = enteroPositivo(req.params.id);
            const version = enteroPositivo(req.params.version);
            const documento = await Contratos.descargar(id, version);
            res.set('Cache-Control', 'private, no-store');
            res.set('Content-Type', 'application/pdf');
            res.set('Content-Disposition', `inline; filename="INF-${id}-V${version}.pdf"`);
            return res.send(documento.archivo_pdf_generado);
        } catch (error) {
            if (error.status) return res.status(error.status).send(error.message);
            return next(error);
        }
    }

    // El archivo firmado sigue en el almacenamiento privado que ya usaba ZABAVA.
    static async descargarFirma(req, res, next) {
        try {
            const id = enteroPositivo(req.params.id);
            const version = enteroPositivo(req.params.version);
            const url = new URL(await Contratos.archivoFirmado(id, version));
            const cuenta = cloudinary.config().cloud_name;
            const prefijo = `/${cuenta}/raw/authenticated/`;
            if (url.protocol !== 'https:' || url.hostname !== 'res.cloudinary.com' || !url.pathname.startsWith(prefijo)) {
                throw errorHttp('El archivo histórico no usa la ruta privada esperada.', 409);
            }
            const archivo = decodeURIComponent(url.pathname.slice(prefijo.length)).replace(/^v\d+\//, '');
            if (!/^contratosHelpingBee\/firma-\d+-[a-f0-9-]+\.pdf$/i.test(archivo)) {
                throw errorHttp('El identificador del archivo histórico no es válido.', 409);
            }
            const enlace = cloudinary.utils.private_download_url(archivo, '', {
                resource_type: 'raw', type: 'authenticated', expires_at: Math.floor(Date.now() / 1000) + 300
            });
            res.set('Cache-Control', 'private, no-store');
            return res.redirect(enlace);
        } catch (error) {
            if (error.status) return res.status(error.status).send(error.message);
            return next(error);
        }
    }

    // SUBIR PDF DEL CONTRATO FIRMADO
    static async subirContrato(req, res) {
        let subida = null;

        try {
            const id = enteroPositivo(req.params.id);

            const version = enteroPositivo(req.body.version);
            if (req.body.confirmar_firma !== '1') throw errorHttp('Confirma que el contrato está firmado.');

            if (!req.file) {
                throw errorHttp(
                    'Selecciona un PDF firmado.'
                );
            }

            // Comprobar la firma básica del archivo PDF
            const firma = req.file.buffer
                .subarray(0, 5)
                .toString('ascii');

            if (firma !== '%PDF-') {
                throw errorHttp(
                    'El archivo no parece ser un PDF válido.'
                );
            }

            await Contratos.validarFirma(id, version);

            // Subir el PDF autenticado
            subida = await subirPDF(
                req.file.buffer,
                id
            );

            // Guardar su URL en MySQL
            await Contratos.guardarFirma(id, version, subida.secure_url);

            return res.redirect(
                `/admin/inflables/caja/reservaciones/${id}/contratos?ok=firma`
            );

        } catch (error) {

            // Si falla MySQL, eliminar la subida nueva
            if (subida?.public_id) {
                try {
                    await cloudinary.uploader.destroy(
                        subida.public_id,
                        {
                            resource_type: 'raw',
                            type: 'authenticated'
                        }
                    );

                } catch (errorNube) {
                    console.error(
                        'No se pudo revertir PDF en Cloudinary:',
                        errorNube
                    );
                }
            }

            console.error(
                'Error al subir contrato:',
                error
            );

            return res.status(error.status || 500).send(
                error.status
                    ? error.message
                    : 'No se pudo guardar el contrato firmado.'
            );
        }
    }
}

module.exports = RentaInflablesController;
