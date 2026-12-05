'use strict';

// PDF de texto sencillo, sin dependencias ni servicios de terceros.
function textoPDF(valor) {
    return String(valor ?? '').normalize('NFC').replace(/[^\x20-\x7E\xA0-\xFF]/g, ' ')
        .replace(/[\\()]/g, '\\$&');
}

// anchos de las fuentes estándar del PDF, en milésimas de punto
const ANCHO_NORMAL = [
    0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    250, 333, 408, 500, 500, 833, 778, 180, 333, 333, 500, 564, 250, 333, 250, 278,
    500, 500, 500, 500, 500, 500, 500, 500, 500, 500, 278, 278, 564, 564, 564, 444,
    921, 722, 667, 667, 722, 611, 556, 722, 722, 333, 389, 722, 611, 889, 722, 722,
    556, 722, 667, 556, 611, 722, 722, 944, 722, 722, 611, 333, 278, 333, 469, 500,
    333, 444, 500, 444, 500, 444, 333, 500, 500, 278, 278, 500, 278, 778, 500, 500,
    500, 500, 333, 389, 278, 500, 500, 722, 500, 500, 444, 480, 200, 480, 541, 350,
    500, 350, 333, 500, 444, 1000, 500, 500, 333, 1000, 556, 333, 889, 350, 611, 350,
    350, 333, 333, 444, 444, 350, 500, 1000, 333, 980, 389, 333, 722, 350, 444, 722,
    250, 333, 500, 500, 500, 500, 200, 500, 333, 760, 276, 500, 564, 333, 760, 333,
    400, 564, 300, 300, 333, 500, 453, 250, 333, 300, 310, 500, 750, 750, 750, 444,
    722, 722, 722, 722, 722, 722, 889, 667, 611, 611, 611, 611, 333, 333, 333, 333,
    722, 722, 722, 722, 722, 722, 722, 564, 722, 722, 722, 722, 722, 722, 556, 500,
    444, 444, 444, 444, 444, 444, 667, 444, 444, 444, 444, 444, 278, 278, 278, 278,
    500, 500, 500, 500, 500, 500, 500, 564, 500, 500, 500, 500, 500, 500, 500, 500,
];
const ANCHO_NEGRITA = [
    0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    250, 333, 555, 500, 500, 1000, 833, 278, 333, 333, 500, 570, 250, 333, 250, 278,
    500, 500, 500, 500, 500, 500, 500, 500, 500, 500, 333, 333, 570, 570, 570, 500,
    930, 722, 667, 722, 722, 667, 611, 778, 778, 389, 500, 778, 667, 944, 722, 778,
    611, 778, 722, 556, 667, 722, 722, 1000, 722, 722, 667, 333, 278, 333, 581, 500,
    333, 500, 556, 444, 556, 444, 333, 500, 556, 278, 333, 556, 278, 833, 556, 500,
    556, 556, 444, 389, 333, 556, 500, 722, 500, 500, 444, 394, 220, 394, 520, 350,
    500, 350, 333, 500, 500, 1000, 500, 500, 333, 1000, 556, 333, 1000, 350, 667, 350,
    350, 333, 333, 500, 500, 350, 500, 1000, 333, 1000, 389, 333, 722, 350, 444, 722,
    250, 333, 500, 500, 500, 500, 220, 500, 333, 747, 300, 500, 570, 333, 747, 333,
    400, 570, 300, 300, 333, 556, 540, 250, 333, 300, 330, 500, 750, 750, 750, 500,
    722, 722, 722, 722, 722, 722, 1000, 722, 667, 667, 667, 667, 389, 389, 389, 389,
    722, 722, 778, 778, 778, 778, 778, 570, 778, 722, 722, 722, 722, 722, 611, 556,
    500, 500, 500, 500, 500, 500, 722, 444, 444, 444, 444, 444, 278, 278, 278, 278,
    500, 556, 500, 500, 500, 500, 500, 570, 500, 556, 556, 556, 556, 500, 556, 500,
];

const MARGEN = 60;
const DERECHA = 552;
const ANCHO = DERECHA - MARGEN;
const TAM = 12;
const INTERLINEADO = 15;
const SANGRIA = 24;
const AZUL = '0.12 0.23 0.40 rg';
const MORADO = '0.29 0.18 0.41 rg';
const NEGRO = '0.10 0.10 0.10 rg';

function limpiar(valor) {
    return String(valor ?? '').normalize('NFC')
        .replace(/\s+/g, ' ').replace(/[^\x20-\x7E\xA0-\xFF]/g, ' ').trim();
}

function anchoTexto(texto, tam = TAM, negrita = false) {
    const anchos = negrita ? ANCHO_NEGRITA : ANCHO_NORMAL;
    return [...texto].reduce((total, letra) => total + (anchos[letra.charCodeAt(0)] || 0), 0) * tam / 1000;
}

// ajustamos cada línea por su ancho real, no por cantidad de caracteres
function dividir(texto, sangria = 0) {
    const palabras = limpiar(texto).split(' ');
    const lineas = [];
    let linea = '';
    let limite = ANCHO - sangria;
    function guardar() {
        if (linea) lineas.push(linea);
        linea = '';
        limite = ANCHO;
    }
    for (let palabra of palabras) {
        if (!palabra) continue;
        const propuesta = linea ? `${linea} ${palabra}` : palabra;
        if (anchoTexto(propuesta) <= limite) {
            linea = propuesta;
            continue;
        }
        if (linea) guardar();
        while (anchoTexto(palabra) > limite) {
            let corte = 1;
            while (corte < palabra.length && anchoTexto(palabra.slice(0, corte + 1)) <= limite) corte++;
            linea = palabra.slice(0, corte);
            palabra = palabra.slice(corte);
            guardar();
        }
        linea = palabra;
    }
    if (linea) lineas.push(linea);
    return lineas;
}

function generarPDF({ titulo, folio, bloques }) {
    const paginas = [];
    let comandos, y;
    const escribir = (texto, x, altura, fuente = 'F1', tam = TAM, separacion = 0) => {
        comandos.push(`BT /${fuente} ${tam} Tf ${separacion.toFixed(3)} Tw 1 0 0 1 ${x.toFixed(2)} ${altura.toFixed(2)} Tm (${textoPDF(texto)}) Tj ET`);
    };
    function centrar(texto, altura, fuente = 'F1', tam = TAM, centro = 306) {
        escribir(texto, centro - anchoTexto(limpiar(texto), tam, fuente === 'F2') / 2, altura, fuente, tam);
    }
    function pagina() {
        comandos = [];
        paginas.push(comandos);
        if (paginas.length === 1) {
            comandos.push(MORADO);
            centrar('ZABAVA', 739, 'F2', 19);
            comandos.push(AZUL);
            centrar(titulo, 715, 'F2', 14);
            comandos.push(NEGRO);
            centrar(`Folio: ${folio}`, 695, 'F1');
            comandos.push('0.29 0.18 0.41 RG 0.6 w 60 682 m 552 682 l S');
            y = 662;
        } else {
            comandos.push(MORADO);
            escribir('ZABAVA', MARGEN, 740, 'F2', 12);
            comandos.push(NEGRO);
            const referencia = `Folio: ${folio}`;
            escribir(referencia, DERECHA - anchoTexto(limpiar(referencia)), 740);
            comandos.push('0.29 0.18 0.41 RG 0.6 w 60 730 m 552 730 l S');
            y = 710;
        }
    }
    function espacio(alto) {
        if (y - alto < 54) pagina();
    }
    function parrafo(texto, esDato = false) {
        const sangria = esDato ? 0 : SANGRIA;
        const lineas = dividir(texto, sangria);
        const alto = lineas.length * INTERLINEADO + (esDato ? 2 : 7);
        if (alto <= 640) espacio(alto);
        lineas.forEach((linea, i) => {
            espacio(INTERLINEADO);
            const margen = i === 0 ? sangria : 0;
            const huecos = (linea.match(/ /g) || []).length;
            const restante = ANCHO - margen - anchoTexto(linea);
            const ajuste = !esDato && i < lineas.length - 1 && huecos > 0
                ? Math.max(0, restante / huecos) : 0;
            escribir(linea, MARGEN + margen, y, 'F1', TAM, ajuste);
            y -= INTERLINEADO;
        });
        y -= esDato ? 2 : 7;
    }
    pagina();
    for (let i = 0; i < bloques.length; i++) {
        const bloque = bloques[i];
        if (bloque.firmas) {
            espacio(76);
            comandos.push(`0.20 0.20 0.20 RG 0.6 w 60 ${y-44} m 272 ${y-44} l S 340 ${y-44} m 552 ${y-44} l S`);
            centrar('Firma del cliente', y-61, 'F1', TAM, 166);
            centrar('Representante de ZABAVA', y-61, 'F1', TAM, 446);
            y -= 76;
            continue;
        }
        if (bloque.titulo) {
            const primero = bloque.datos?.[0] || bloque.textos?.[0] || '';
            const alto = 22 + dividir(primero, bloque.datos?.length ? 0 : SANGRIA).length * INTERLINEADO + 7;
            // la aceptación y las firmas deben quedar juntas cuando sea posible
            espacio(alto + (bloques[i+1]?.firmas ? 82 : 0));
            comandos.push(AZUL);
            escribir(bloque.titulo, MARGEN, y, 'F2');
            comandos.push(NEGRO);
            y -= 20;
        }
        for (const dato of bloque.datos || []) parrafo(dato, true);
        for (const texto of bloque.textos || []) parrafo(texto);
        y -= 6;
    }
    const objetos = ['<< /Type /Catalog /Pages 2 0 R >>', '',
        '<< /Type /Font /Subtype /Type1 /BaseFont /Times-Roman /Encoding /WinAnsiEncoding >>',
        '<< /Type /Font /Subtype /Type1 /BaseFont /Times-Bold /Encoding /WinAnsiEncoding >>'];
    const hijos = [];
    paginas.forEach((contenido, i) => {
        const id = objetos.length + 1;
        hijos.push(`${id} 0 R`);
        contenido.push('0.35 0.35 0.35 rg');
        const pie = `Página ${i+1} de ${paginas.length}`;
        const x = 306 - anchoTexto(pie, 12) / 2;
        contenido.push(`BT /F1 12 Tf 0 Tw 1 0 0 1 ${x.toFixed(2)} 31 Tm (${textoPDF(pie)}) Tj ET`);
        const stream = contenido.join('\n') + '\n';
        objetos.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${id+1} 0 R >>`,
            `<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}endstream`);
    });
    objetos[1] = `<< /Type /Pages /Count ${hijos.length} /Kids [${hijos.join(' ')}] >>`;
    const partes = [Buffer.from('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n', 'latin1')];
    const offsets = [0];
    let posicion = partes[0].length;
    objetos.forEach((objeto, i) => {
        offsets.push(posicion);
        const buffer = Buffer.from(`${i+1} 0 obj\n${objeto}\nendobj\n`, 'latin1');
        partes.push(buffer);
        posicion += buffer.length;
    });
    partes.push(Buffer.from(`xref\n0 ${offsets.length}\n0000000000 65535 f \n${offsets.slice(1).map(n => String(n).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${posicion}\n%%EOF\n`, 'ascii'));
    return Buffer.concat(partes);
}

module.exports = { generarPDF };
