const Limpieza = require('./LimpiezaInflablesModel');

const DIAS_RECUPERACION = 2;

function evaluar(info) {
    const critico = ['MANTENIMIENTO', 'FUERA_SERVICIO'].includes(info.ultima_revision);
    const limpieza = Number(info.pendiente_revision) === 1 || info.ultima_revision === 'REQUIERE_LIMPIEZA';
    const ocupada = Number(info.ocupada) === 1;
    const requiereRevision = critico || (limpieza && Number(info.fecha_cercana) === 1);
    const disponible = Number(info.activo) === 1 && !ocupada && !requiereRevision && !Number(info.fecha_pasada);
    return { disponible, ocupada, requiere_revision: requiereRevision,
        aviso: limpieza && disponible ? 'Pendiente de limpieza o revisión antes de la entrega.' : null };
}

async function consultar(c, id, inicio, fin, excluidos = []) {
    const ahora = Limpieza.ahoraLocal();
    const [filas] = await c.query(`SELECT j.activo,
        EXISTS (SELECT 1 FROM reservacion_inflable ri WHERE ri.inflable_id = j.id
            AND ${Limpieza.condicionPendiente}) AS pendiente_revision,
        (SELECT resultado FROM revision_inflable WHERE inflable_id = j.id
            ORDER BY fecha DESC, id DESC LIMIT 1) AS ultima_revision,
        EXISTS (SELECT 1 FROM reservacion_inflable ri WHERE ri.inflable_id = j.id
            AND ri.estado <> 'Cancelada' AND ri.id NOT IN (?)
            AND ri.inicio < DATE_ADD(?, INTERVAL ${DIAS_RECUPERACION} DAY)
            AND DATE_ADD(ri.fin, INTERVAL ${DIAS_RECUPERACION} DAY) > ?) AS ocupada,
        (? < DATE_ADD(DATE(?), INTERVAL ${DIAS_RECUPERACION + 1} DAY)) AS fecha_cercana,
        (DATE(?) < DATE(?)) AS fecha_pasada
        FROM juegos_inflables j WHERE j.id = ?`,
        [ahora, excluidos.length ? excluidos : [0], fin, inicio, inicio, ahora, inicio, ahora, id]);
    return filas.length ? evaluar(filas[0]) : null;
}

module.exports = { consultar, evaluar };
