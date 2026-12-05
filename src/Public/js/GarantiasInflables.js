document.addEventListener('DOMContentLoaded', () => {
    const buscar = document.getElementById('buscarGarantias');
    const estado = document.getElementById('estadoGarantias');
    const lista = document.getElementById('listaGarantias');
    if (!buscar || !estado || !lista) return;

    function filtrar() {
        const texto = buscar.value.trim().toLowerCase();
        lista.querySelectorAll('tr').forEach(fila => {
            const coincide = fila.cells[0].textContent.toLowerCase().includes(texto);
            fila.hidden = !coincide || (estado.value !== 'todas' && fila.dataset.estado !== estado.value);
        });
    }
    buscar.addEventListener('input', filtrar);
    estado.addEventListener('change', filtrar);
    filtrar();
});
