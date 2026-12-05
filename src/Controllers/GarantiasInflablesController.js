const Garantias = require('../models/GarantiasInflablesModel');

exports.operar = async (req, res, next) => {
    try {
        await Garantias.operar(Number(req.params.id), Number(req.user?.id ?? req.user?.id_usuario), req.body);
        const panel = req.body.accion === 'devolver_cancelacion' ? 'devoluciones' : 'garantias';
        return res.redirect('/rentas?seccion=pagos&origen=inflables&aviso=garantia_registrada&panel=' + panel);
    } catch (error) {
        if (error.status) {
            // No se guardó ningún movimiento si falla la transacción.
            return res.status(error.status).send(error.message);
        }
        return next(error);
    }
};
