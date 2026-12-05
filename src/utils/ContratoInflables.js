'use strict';

const { generarPDF } = require('./ContratoPDF');
const dinero = valor => '$' + Number(valor || 0).toFixed(2) + ' MXN';
const dato = valor => valor === null || valor === undefined || valor === '' ? 'No registrado' : String(valor);
const fecha = valor => valor ? String(valor).slice(0, 10).split('-').reverse().join('/') : 'No registrada';

function generarContrato(r, contrato) {
    const precio = Number(r.tarifa_acordada);
    const pagado = Number(r.pagado || 0);
    const garantia = Number(r.garantia_acordada || 0);
    const bloques = [
        { datos: [`Versión ${contrato.version} | Reservación #${r.reservacion_id} | Emitido: ${contrato.fecha_local}`], textos: [
            'ZABAVA y la persona contratante acuerdan la renta temporal del equipo descrito, conforme a las siguientes condiciones.'] },
        { titulo: '1. Datos del cliente y del servicio', datos: [
            `Cliente: ${dato(r.cliente)} | Teléfono: ${dato(r.telefono)}`,
            `Correo: ${dato(r.email)}`,
            `Inflable: ${dato(r.inflable)} | Evento: ${dato(r.nombre_evento || r.tipo_evento)}`,
            `Instalación: ${fecha(r.fecha_instalacion)} | Evento: ${fecha(r.fecha_evento)}`,
            `Periodo reservado (termina al llegar al límite indicado): ${dato(r.inicio_sql)} a ${dato(r.fin_sql)} (hora local).`,
            `Dirección: ${dato(r.direccion_instalacion)} | Lugar: ${dato(r.tipo_lugar)}`,
            `Referencias: ${dato(r.referencias_ubicacion)}`,
            `Medidas del equipo (largo x ancho x alto, m): ${dato(r.largo_m)} x ${dato(r.ancho_m)} x ${dato(r.alto_m)}.`,
            `Requisitos de instalación: ${dato(r.requisitos_instalacion)}`] },
        { titulo: '2. Precio, pagos y garantía', datos: [
            `Precio acordado: ${dinero(precio)} | Apartado aplicado: ${dinero(r.anticipo)}`,
            `Abonos aplicados a renta: ${dinero(pagado)} | Saldo: ${dinero(Math.max(0, precio-pagado))}`,
            ...(pagado > precio ? [`Excedente aplicado: ${dinero(pagado-precio)}. Consultar la solicitud de devolución y sus comprobantes.`] : []),
            `Garantía acordada: ${dinero(garantia)} | Recibida: ${dinero(r.garantia_recibida)} | Pendiente: ${dinero(Math.max(0, garantia-Number(r.garantia_recibida || 0)))}`], textos: [
            'Los importes reflejan el momento de emisión. La renta y la garantía deben cubrirse antes de entregar el equipo. La garantía es independiente del precio de renta y no constituye un cargo definitivo. Los pagos se acreditan mediante sus comprobantes.'] },
        { titulo: '3. Instalación y uso seguro', textos: [
            'El cliente facilitará espacio suficiente, acceso y conexiones requeridas. ZABAVA realizará o autorizará la instalación y verificará que el equipo pueda utilizarse de forma segura. No debe desplazarse ni modificarse el equipo sin autorización.',
            'Los menores deberán permanecer bajo supervisión continua de un adulto responsable. Se respetarán las instrucciones del equipo, sus límites de ocupación, edad y peso. No se permite el uso con calzado, objetos punzantes, alimentos ni bebidas.',
            'Se suspenderá el uso ante lluvia, viento que supere los límites del fabricante, fallas eléctricas, pérdida de inflado o cualquier condición insegura. ZABAVA conserva sus obligaciones de instalación y seguridad.'] },
        { titulo: '4. Devolución, revisión y daños', textos: [
            'El equipo deberá devolverse en las condiciones en que se entregó. Se permite la suciedad que pueda eliminarse con un lavado normal; no se cobrará el desgaste ordinario.',
            'El encargado de revisión documentará los daños atribuibles al cliente y justificará el importe correspondiente. La garantía se devolverá íntegra si no existen cargos. Si hay daños, se aplicará a su costo y se devolverá el sobrante o se cobrará la diferencia. Caja registrará la operación y su comprobante.'] },
        { titulo: '5. Cancelaciones y modificaciones', textos: [
            'Cuando el cliente cancela voluntariamente antes de la entrega, el apartado no se devuelve conforme a la política acordada; los demás abonos y la garantía se concilian según corresponda. Si ZABAVA no puede cumplir y el cliente cancela, se devuelve lo recibido por el servicio y la garantía, evitando duplicar devoluciones.',
            'Si por responsabilidad de ZABAVA se acuerda sustituir el inflable, no se cobra una diferencia por un sustituto más caro. Si es más económico, se reduce el precio y se devuelve únicamente el excedente pagado. Si se acuerda otra fecha, se conservan los abonos. Los cambios voluntarios del cliente se sujetan al precio y a la política de apartado por cambio de fecha.',
            'Toda modificación aceptada de fecha o equipo requiere una nueva versión del contrato; los documentos anteriores se conservan como historial.'] },
        { titulo: '6. Aceptación', textos: [
            'Las partes manifiestan haber leído las condiciones y aceptan el servicio descrito. Las firmas se recaban de forma manual. Este documento no sustituye las obligaciones legales ni limita los derechos que correspondan a las partes.'], firmas: false },
        { firmas: true }
    ];
    return generarPDF({ titulo: 'CONTRATO DE RENTA DE JUEGO INFLABLE', folio: contrato.folio, bloques });
}

module.exports = { generarContrato };
