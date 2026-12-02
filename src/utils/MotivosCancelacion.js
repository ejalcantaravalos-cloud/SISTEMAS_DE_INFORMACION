const cliente = [
    'Cambio de planes',
    'Error en la reservación o pedido',
    'Ya no requiere el servicio',
    'Otro motivo'
];

const negocio = {
    eventos: 
    [
        'Salón fuera de servicio',
        'Trampolín fuera de servicio',
        'Problemas en las instalaciones',
        'Error en la reservación',
        'Otro motivo'
    ],
    inflables: 
    [
        'Trampolín fuera de servicio',
        'Inflable dañado',
        'Problemas de instalación',
        'Error en la reservación',
        'Otro motivo'
    ],
    restaurante: 
    [
        'Ingredientes insuficientes',
        'Producto agotado',
        'Equipo de cocina fuera de servicio',
        'Imposibilidad de preparar el pedido',
        'Cierre imprevisto del establecimiento',
        'Otro motivo'
    ]
};

module.exports = { cliente, negocio };
