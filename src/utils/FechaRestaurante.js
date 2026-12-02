'use strict';

const zona = 'America/Mexico_City';
const formato = new Intl.DateTimeFormat('en-CA', {
    timeZone: zona, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
});

function partes(fecha) {
    return Object.fromEntries(formato.formatToParts(fecha).map(p => [p.type, p.value]));
}

function hoy(ahora = new Date()) {
    const p = partes(ahora);
    return `${p.year}-${p.month}-${p.day}`;
}

function valida(dia) {
    if (typeof dia !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dia) || dia < '1000-01-01') return false;
    const f = new Date(`${dia}T00:00:00Z`);
    return Number.isFinite(f.getTime()) && f.toISOString().slice(0, 10) === dia;
}

function mover(dia, dias) {
    const f = new Date(`${dia}T00:00:00Z`);
    f.setUTCDate(f.getUTCDate() + dias);
    return f.toISOString().slice(0, 10);
}

// Convierte la medianoche de México a UTC, incluyendo cambios históricos de horario.
function medianoche(dia) {
    const objetivo = Date.parse(`${dia}T00:00:00Z`);
    let instante = objetivo;
    for (let i = 0; i < 4; i++) {
        const p = partes(new Date(instante));
        const local = Date.parse(`${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}Z`);
        const ajuste = objetivo - local;
        if (!ajuste) break;
        instante += ajuste;
    }
    return new Date(instante).toISOString().slice(0, 19).replace('T', ' ');
}

function filtro(valor, ahora = new Date()) {
    const actual = hoy(ahora);
    const dia = valida(valor) && valor <= actual ? valor : actual;
    const siguiente = mover(dia, 1);
    return { dia, hoy: actual, anterior: mover(dia, -1), siguiente,
        inicio: medianoche(dia), fin: medianoche(siguiente) };
}

module.exports = { filtro, hoy };
