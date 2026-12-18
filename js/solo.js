// ─────────────────────────────────────────────────────────────
// js/solo.js — El Cronograma de Fábrica para verlo desde Diseño: /planta/?solo=cronograma
// Solo lectura: se puede mirar, buscar, cambiar de vista e imprimir. Nada se guarda desde aquí.
// Sin ese parámetro este archivo no hace nada.
// ─────────────────────────────────────────────────────────────
(function () {
  var mm = location.search.match(/[?&]solo=(cronograma|muestras)(&|$)/);
  if (!mm) return;
  var MUESTRAS = mm[1] === 'muestras';   // ?solo=muestras: la pestaña Muestras para verla y editarla desde Diseño

  // Nada sale de esta página que no sea leer
  var leer = window.fetch.bind(window);
  window.fetch = function (input, init) {
    var m = String((init && init.method) || (input && input.method) || 'GET').toUpperCase();
    var u = typeof input === 'string' ? input : (input && input.url) || String(input);
    if (m === 'GET' || m === 'HEAD' || m === 'OPTIONS' || /\/auth\/v1\//.test(u)
        || /\/rest\/v1\/rpc\/(vista_proyectos|columnas_privadas)(\?|$)/.test(u)
        || (MUESTRAS && /\/rest\/v1\/muestras(\?|$)/.test(u))
        || (MUESTRAS && /\/storage\/v1\/object\/muestras\//.test(u))
        || (MUESTRAS && /^https:\/\/script\.google(usercontent)?\.com\//.test(u))) return leer(input, init);   // en Muestras solo se puede escribir en la tabla de muestras
    return Promise.resolve(new Response(JSON.stringify({ message: 'Solo lectura' }), { status: 403, headers: { 'Content-Type': 'application/json' } }));
  };

  var st = document.createElement('style');
  st.textContent = MUESTRAS ? ('.app-nav, #global-shift-banner, #pf-marca, [class^="wc-ag"], [id^="wc-ag"] { display: none !important; }'
    + '.tab-screen:not(#tab-panel) { display: none !important; }'
    + '#tab-panel { display: block !important; }'
    + '#panel-subtabs, #panel-metrics, #panel-body { display: none !important; }'
    + '.app-body { padding-top: 0 !important; margin-top: 0 !important; }')
    : '.app-nav, #global-shift-banner, #pf-marca, [class^="wc-ag"], [id^="wc-ag"], .cron-javier-btn, .cron-view-btn[data-view="orden"] { display: none !important; }'
    + '.tab-screen:not(#tab-cronograma) { display: none !important; }'
    + '#tab-cronograma { display: block !important; }'
    + '.app-body { padding-top: 0 !important; margin-top: 0 !important; }'
    + '#cronograma-container input:not(#cron-search), #cronograma-container select, #cronograma-container textarea { pointer-events: none !important; border-color: transparent !important; background: transparent !important; }'
    + '#cronograma-container input::placeholder { color: transparent !important; }'
    + '#cronograma-container input[type="date"]::-webkit-calendar-picker-indicator { display: none; }';
  (document.head || document.documentElement).appendChild(st);

  function bloquear() {
    document.querySelectorAll('#cronograma-container input:not(#cron-search), #cronograma-container select, #cronograma-container textarea').forEach(function (e) {
      if (!e.disabled) e.disabled = true;
    });
  }

  document.addEventListener('DOMContentLoaded', function () {
    var nada = function () { return Promise.resolve([]); };
    try {
      if (typeof DB !== 'undefined') Object.keys(DB).forEach(function (k) {
        if (typeof DB[k] === 'function' && /^(set|add|remove|upsert|update|delete|fin|mark|claim|unmark|seed|resolve|setup)/.test(k)) DB[k] = nada;
      });
    } catch (e) {}
    try {
      if (typeof PlantaAPI !== 'undefined') ['setField', 'removeField', 'setDueDate', 'clearDueDate', 'setStatus', 'markComplete'].forEach(function (k) {
        if (PlantaAPI[k]) PlantaAPI[k] = nada;
      });
    } catch (e) {}
    try {
      if (typeof Cronograma !== 'undefined') {
        Cronograma._autoFechaEmpaque = nada;
        Cronograma._autoComentarioEmpaque = function () {};
        Cronograma._shiftsBannerHtml = function () { return ''; };
        if (Cronograma._fabView === 'orden') Cronograma._fabView = 'proyecto';
      }
    } catch (e) {}
    if (MUESTRAS) {
      // se espera a que el Panel arranque y se abre directo la pestaña Muestras
      var vez = 0, esp = setInterval(function () {
        vez++;
        if (typeof Panel === 'undefined') { if (vez > 200) clearInterval(esp); return; }
        if (!Panel._subOk && vez < 40) return;
        clearInterval(esp);
        try { if (!Panel._subOk && Panel._initSubtabs) Panel._initSubtabs(); Panel._sub = 'muestras'; Panel._applySub(); } catch (e) { console.warn('[muestras]', e); }
      }, 150);
      return;
    }
    bloquear();
    new MutationObserver(bloquear).observe(document.body, { childList: true, subtree: true });
    var b = document.querySelector('.nav-btn[data-tab="cronograma"]');
    setTimeout(function () { if (b) b.click(); }, 0);
  });
})();
