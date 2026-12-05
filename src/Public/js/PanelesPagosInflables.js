(() => {
    const acciones = document.getElementById('accionesPagosInflables');
    if (!acciones) return;

    const botones = Array.from(acciones.querySelectorAll('[data-panel-pagos]'));
    const paneles = { saldos: 'panelSaldos', garantias: 'panelGarantias', devoluciones: 'panelDevoluciones' };
    const url = new URL(window.location.href);

    // al regresar de una operación mostramos el apartado correspondiente
    function mostrarPanel(id, actualizarURL = false) {
        if (!botones.some(boton => boton.dataset.panelPagos === id)) id = 'panelSaldos';
        botones.forEach(boton => {
            const activo = boton.dataset.panelPagos === id;
            document.getElementById(boton.dataset.panelPagos).hidden = !activo;
            boton.classList.toggle('active', activo);
            boton.setAttribute('aria-pressed', String(activo));
        });
        if (actualizarURL) {
            const destino = new URL(window.location.href);
            const clave = Object.keys(paneles).find(nombre => paneles[nombre] === id);
            destino.searchParams.set('panel', clave);
            window.history.replaceState(null, '', destino);
        }
    }

    acciones.hidden = false;
    botones.forEach(boton => boton.addEventListener('click', () => mostrarPanel(boton.dataset.panelPagos, true)));
    const inicial = paneles[url.searchParams.get('panel')]
        || (url.searchParams.get('aviso') === 'garantia_registrada' ? paneles.garantias : paneles.saldos);
    mostrarPanel(inicial);

    const buscar = document.getElementById('buscarSaldosInflables');
    const lista = document.getElementById('listaSaldosInflables');
    const total = document.getElementById('totalSaldosInflables');
    if (buscar && lista && total) {
        buscar.addEventListener('input', () => {
            const texto = buscar.value.trim().toLowerCase();
            let visibles = 0;
            lista.querySelectorAll('tr').forEach(fila => {
                const datos = fila.cells[0].textContent + ' ' + fila.cells[1].textContent;
                fila.hidden = !datos.toLowerCase().includes(texto);
                if (!fila.hidden) visibles++;
            });
            total.textContent = visibles + ' registro(s)';
        });
    }
})();
