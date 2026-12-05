(() => {
    const zona = document.getElementById('zonaRegistrados');
    if (!zona) return;

    const botones = zona.querySelectorAll('[data-panel-reserva]');

    // mostramos solo el apartado que se quiere consultar
    function mostrarPanel(id) {
        botones.forEach(boton => {
            const panel = document.getElementById(boton.dataset.panelReserva);
            const abierto = panel.id === id;

            panel.hidden = !abierto;
            boton.classList.toggle('active', abierto);
            boton.setAttribute('aria-expanded', String(abierto));
        });
    }

    botones.forEach(boton => {
        boton.addEventListener('click', () => {
            const abierto = boton.getAttribute('aria-expanded') === 'true';
            mostrarPanel(abierto ? null : boton.dataset.panelReserva);
        });
    });

    // al guardar un contacto o reparación, regresamos a las incidencias
    const parametros = new URLSearchParams(window.location.search);
    const resultado = parametros.get('ok');
    if (!zona.hidden && ['contacto', 'incidencia'].includes(resultado)) {
        mostrarPanel('panelIncidencias');
    } else if (!zona.hidden && parametros.get('panel') === 'cargos') {
        mostrarPanel('panelCargosDano');
    }
})();
