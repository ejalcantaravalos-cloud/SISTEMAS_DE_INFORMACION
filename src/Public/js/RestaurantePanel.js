'use strict';

(() => {
    const eventos = document.getElementById('listaComidaEventos');
    const estadoEventos = document.getElementById('estadoComidaEventos');
    const comandas = document.getElementById('restauranteComandas');
    const estadoComandas = document.getElementById('estadoComandas');
    let consultandoEventos = false;
    let consultandoComandas = false;
    let guardandoEvento = false;
    let enviandoComanda = false;
    let versionEventos = 0;
    let consultaEventos = null;

    function texto(elemento, mensaje) {
        if (elemento && elemento.textContent !== mensaje) {
            elemento.textContent = mensaje;
        }
    }

    function contador(id, cantidad, etiqueta) {
        const elemento = document.getElementById(id);
        if (!elemento) return;
        elemento.hidden = cantidad === 0;
        texto(elemento, String(cantidad));
        elemento.setAttribute('aria-label', etiqueta);
    }

    function avisar(tipo, mensaje) {
        if (typeof window.mostrarAvisoZabava === 'function') {
            window.mostrarAvisoZabava(tipo, mensaje);
        } else {
            window.alert(mensaje);
        }
    }

    async function consultar(url) {
        const respuesta = await fetch(url, {
            cache: 'no-store',
            headers: { Accept: 'text/html' }
        });
        if (!respuesta.ok || respuesta.redirected) {
            throw new Error('No se pudo consultar. Revisa tu conexión o sesión.');
        }
        return new DOMParser().parseFromString(await respuesta.text(), 'text/html');
    }

    // Actualizar solo las tarjetas. No mover un botón que se esté utilizando.
    async function actualizarEventos(forzar = false) {
        if (!eventos || consultandoEventos || guardandoEvento) return;
        if (!forzar && eventos.contains(document.activeElement)) return;
        consultandoEventos = true;
        const version = versionEventos;
        try {
            const documento = await consultar('/ordenes/eventos-comida?panel=1');
            const tarjetas = documento.querySelector('[data-eventos-pendientes]');
            if (!tarjetas) throw new Error('Respuesta de eventos inválida.');
            const cantidad = Number(tarjetas.dataset.eventosPendientes);
            if (!Number.isSafeInteger(cantidad) || cantidad < 0) throw new Error('Conteo inválido.');
            if (version !== versionEventos || guardandoEvento || (!forzar && eventos.contains(document.activeElement))) return;
            if (eventos.innerHTML !== tarjetas.outerHTML) {
                eventos.replaceChildren(tarjetas);
            }
            contador('contadorEventosNav', cantidad, `${cantidad} eventos requieren tu atención`);
            contador('contadorEventosPanel', cantidad, `${cantidad} eventos requieren tu atención`);
            texto(estadoEventos, cantidad ? `${cantidad} evento(s) requieren tu atención.` : 'Sin acciones pendientes para tu rol.');
        } catch (error) {
            texto(estadoEventos, 'No se pudo actualizar. Las tarjetas pueden estar desactualizadas.');
            contador('contadorEventosNav', '!', 'No se pudo actualizar la agenda');
            contador('contadorEventosPanel', '!', 'No se pudo actualizar la agenda');
        } finally {
            consultandoEventos = false;
        }
    }

    async function actualizarComandas() {
        if (!comandas || consultandoComandas || enviandoComanda || comandas.contains(document.activeElement)) return;
        consultandoComandas = true;
        try {
            const documento = await consultar(comandas.dataset.ruta);
            const nuevas = documento.getElementById('restauranteComandas');
            if (!nuevas) throw new Error('Respuesta de comandas inválida.');
            if (enviandoComanda || comandas.contains(document.activeElement)) return;
            if (comandas.innerHTML !== nuevas.innerHTML) {
                comandas.replaceChildren(...nuevas.childNodes);
            }
            texto(document.getElementById('contadorComandas'), nuevas.dataset.pendientes);
            texto(estadoComandas, 'Actualización automática cada 15 segundos.');
        } catch (error) {
            texto(estadoComandas, 'No se pudo actualizar. Los pedidos pueden estar desactualizados.');
        } finally {
            consultandoComandas = false;
        }
    }

    // Conservar los POST y validaciones del restaurante normal.
    if (comandas) {
        comandas.addEventListener('submit', event => {
            if (event.defaultPrevented) return;
            enviandoComanda = true;
        });
    }

    // Los eventos se atienden en la misma pantalla.
    if (eventos) {
        eventos.addEventListener('submit', async event => {
            const form = event.target.closest('form[data-accion-evento]');
            if (!form) return;
            event.preventDefault();
            if (guardandoEvento) return;
            if (form.action.endsWith('/entregar') && !window.confirm('¿Confirmas la entrega de los alimentos al salón?')) return;

            guardandoEvento = true;
            versionEventos++;
            const botones = eventos.querySelectorAll('button[type="submit"]');
            botones.forEach(boton => { boton.disabled = true; });
            let mensaje, tipo;
            try {
                const respuesta = await fetch(form.action, {
                    method: 'POST',
                    headers: { Accept: 'application/json' },
                    body: new URLSearchParams(new FormData(form))
                });
                if (respuesta.redirected || !respuesta.headers.get('content-type')?.includes('application/json')) {
                    throw new Error('No se pudo confirmar la operación. Actualiza la agenda antes de volver a intentarlo.');
                }
                const datos = await respuesta.json();
                if (!respuesta.ok) throw new Error(datos.error || 'No se pudo completar la operación.');
                tipo = 'exito';
                mensaje = datos.mensaje;
            } catch (error) {
                tipo = 'error';
                mensaje = error.message || 'Revisa la agenda antes de volver a intentarlo.';
            } finally {
                guardandoEvento = false;
                botones.forEach(boton => { boton.disabled = false; });
            }
            // Descartar la consulta anterior y volver a leer después del POST.
            if (consultaEventos) await consultaEventos;
            await actualizarEventos(true);
            avisar(tipo, mensaje);
        });
    }

    function actualizar() {
        if (!consultandoEventos && !guardandoEvento) {
            consultaEventos = actualizarEventos();
        }
        actualizarComandas();
    }

    document.querySelectorAll('[data-actualizar-panel]').forEach(boton => {
        boton.addEventListener('click', actualizar);
    });
    actualizar();
    setInterval(() => { if (!document.hidden) actualizar(); }, 15000);
    document.addEventListener('visibilitychange', () => {
        if (!document.hidden) actualizar();
    });
})();
