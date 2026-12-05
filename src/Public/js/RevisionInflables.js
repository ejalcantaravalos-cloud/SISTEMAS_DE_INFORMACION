document.querySelectorAll('[data-condicion]').forEach(condicion => {
    const formulario = condicion.closest('form');
    const bloque = formulario.querySelector('[data-cargo]');
    const importe = bloque.querySelector('input');
    const notas = formulario.querySelector('textarea');
    const resultado = formulario.querySelector('[name="resultado"]');

    function actualizar() {
        const dano = condicion.value === 'DANO_CLIENTE';
        bloque.hidden = !dano;
        importe.disabled = !dano;
        if (!dano) importe.value = '0';
        notas.required = dano || ['MANTENIMIENTO', 'FUERA_SERVICIO'].includes(resultado.value);
    }

    condicion.addEventListener('change', actualizar);
    resultado.addEventListener('change', actualizar);
    actualizar();
});
