import * as L from './logica.js';

const VERSION = '52';
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// ---------- configuración (por dispositivo) ----------
const CFG_DEF = { presupuesto: 30000, meta: 0, categorias: ['Comida', 'Combustible', 'Super', 'Misc'], clave: '' };
let cfg = { ...CFG_DEF };
try { cfg = { ...CFG_DEF, ...JSON.parse(localStorage.getItem('cfg') || '{}') }; } catch {}
const guardarCfg = () => { localStorage.setItem('cfg', JSON.stringify(cfg)); espejoAjustes(); };

// ---------- datos: IndexedDB, todo queda en el teléfono ----------
const base = new Promise((ok, mal) => {
  const r = indexedDB.open('registro', 2); // v2: + 'ajustes' (copia para el service worker, que no lee localStorage)
  r.onupgradeneeded = () => {
    const db = r.result;
    if (!db.objectStoreNames.contains('items')) db.createObjectStore('items', { keyPath: 'id' });
    if (!db.objectStoreNames.contains('ajustes')) db.createObjectStore('ajustes');
  };
  r.onsuccess = () => {
    r.result.onversionchange = () => r.result.close();
    ok(r.result);
  };
  r.onerror = () => mal(r.error);
});
// meta y presupuesto para el texto del recordatorio (sw.js); la clave no hace falta allá
async function espejoAjustes() {
  try { (await base).transaction('ajustes', 'readwrite').objectStore('ajustes').put({ presupuesto: cfg.presupuesto, meta: metasActuales()?.kcal || 0 }, 'cfg'); } catch {}
}
// peso = el último anotado (Ajustes o Progreso); las metas salen del perfil con ese peso, o de la meta escrita a mano
const pesoActual = () => items.reduce((u, i) => (i.tipo === 'peso' && (!u || i.t > u.t) ? i : u), null)?.kg || 0;
const metasActuales = () => L.metas(cfg.perfil, pesoActual(), cfg.meta);
async function tx(modo, f) {
  const db = await base;
  return new Promise((ok, mal) => {
    const t = db.transaction('items', modo);
    const r = f(t.objectStore('items'));
    t.oncomplete = () => ok(r.result);
    // el error de la operación viene en el evento; t.error sigue null hasta que la transacción aborta
    t.onerror = t.onabort = (ev) => mal(ev.target.error || t.error || new Error('base de datos'));
  });
}
let items = [];
// try: el contador del recordatorio nunca debe impedir que se guarde un registro
const marcarCambio = () => { try { localStorage.setItem('cambios', (Number(localStorage.getItem('cambios')) || 0) + 1); } catch {} };
let nuevo = null; // id de lo recién anotado: destella en el próximo render
async function guardar(it) {
  if (!items.includes(it)) { items.push(it); nuevo = it.id; }
  marcarCambio();
  try { await tx('readwrite', (s) => s.put(it)); } catch (e) { aviso('No se pudo guardar: ' + motivo(e), 8000); }
}
async function borrar(it) {
  items = items.filter((i) => i !== it);
  marcarCambio();
  try { await tx('readwrite', (s) => s.delete(it.id)); } catch (e) { aviso('No se pudo borrar: ' + motivo(e), 8000); }
}

// ---------- estado de la vista ----------
let tab = localStorage.getItem('tab') || 'comida';
let diaOff = 0;
let semOff = 0;
let tiempoElegido = null; // Desayuno… elegido arriba; null = el de la hora
const tiempoVisto = () => tiempoElegido || L.momento(new Date());
// se guarda solo si difiere del de su hora: así, al cambiarle la hora a mano, cambia de grupo solo
const tiempoNuevo = (t) => (tiempoElegido && tiempoElegido !== L.momento(new Date(t)) ? tiempoElegido : undefined);

// accion = ['Deshacer', fn]: el aviso muestra un botón mientras se ve
function aviso(txt, ms = 2200, accion) {
  const a = $('#aviso');
  a.textContent = txt;
  if (accion) {
    const b = document.createElement('button');
    b.textContent = accion[0];
    b.onclick = () => { a.classList.remove('ver'); accion[1](); };
    a.append(b);
  }
  a.classList.toggle('con-accion', !!accion);
  a.classList.add('ver');
  clearTimeout(aviso.t);
  aviso.t = setTimeout(() => a.classList.remove('ver'), ms);
}
// errores inesperados a la vista (en el iPhone no hay consola)
addEventListener('error', (e) => aviso('Error: ' + motivo(e), 8000));
addEventListener('unhandledrejection', (e) => aviso('Error: ' + motivo(e.reason), 8000));
function motivo(e) { return (e && (e.message || e.name)) || String(e); }

function render() {
  for (const b of document.querySelectorAll('[data-tab]')) b.toggleAttribute('aria-current', b.dataset.tab === tab);
  $('#comida').hidden = tab !== 'comida';
  $('#gasto').hidden = tab !== 'gasto';
  $('#progreso').hidden = tab !== 'progreso';
  renderComida();
  renderGasto();
  if (tab === 'progreso') renderProgreso();
  pintarGuardado();
  if (nuevo) {
    document.querySelector(`li[data-id="${CSS.escape(nuevo)}"]`)?.classList.add('nuevo');
    nuevo = null;
  }
  celebrarRacha();
}

// Con la primera comida del día: si la racha llegó a 3, 7, 14, 30… días, celebrarlo (una vez por día).
function celebrarRacha() {
  const hoy = L.diaClave(new Date());
  try { if (localStorage.getItem('racha-aviso') === hoy) return; } catch { return; }
  if (!items.some((i) => i.tipo === 'comida' && i.estado === 'ok' && L.diaClave(new Date(i.t)) === hoy)) return;
  try { localStorage.setItem('racha-aviso', hoy); } catch {}
  const r = L.racha(items);
  if (L.HITOS_RACHA.includes(r)) setTimeout(() => aviso(`${r} días seguidos anotando`, 5000), 4200); // después del aviso de lo anotado
}

function diaVisto() {
  const d = new Date();
  d.setDate(d.getDate() + diaOff);
  return d;
}

function renderComida() {
  const d = diaVisto();
  const k = L.diaClave(d);
  const orden = (i) => L.TIEMPOS.indexOf(L.tiempoDe(i));
  const del = items.filter((i) => i.tipo === 'comida' && L.diaClave(new Date(i.t)) === k).sort((a, b) => orden(a) - orden(b) || (a.t < b.t ? -1 : 1));
  const ok = del.filter((i) => i.estado === 'ok');
  const pend = del.length - ok.length;
  $('#c-dia').textContent = L.etiquetaDia(d, new Date());
  $('#c-texto').placeholder = `¿Qué comiste${diaOff === 0 ? '' : diaOff === -1 ? ' ayer' : ' el ' + L.diaCorto(d)}?`; // lo escrito va a ese día
  $('#c-sig').disabled = diaOff >= 0;
  // franja lun–dom de la semana que se mira: punto = ese día tiene comidas
  const ini = L.inicioSemana(d);
  const kcalDia = new Map();
  for (const i of items) if (i.tipo === 'comida' && i.estado === 'ok') {
    const k = L.diaClave(new Date(i.t));
    kcalDia.set(k, (kcalDia.get(k) || 0) + i.kcal);
  }
  const dias = [...'LMMJVSD'].map((letra, n) => ({ letra, dia: new Date(ini.getFullYear(), ini.getMonth(), ini.getDate() + n) }));
  const m = metasActuales();
  const meta = m?.kcal || 0;
  const ref = meta || Math.max(1, ...dias.map((x) => kcalDia.get(L.diaClave(x.dia)) || 0)); // barra llena = meta (o el día más alto)
  poner($('#c-semana'), dias.map(({ letra, dia }) => {
    const off = diaOff + Math.round((dia - new Date(d.getFullYear(), d.getMonth(), d.getDate())) / 864e5);
    const kc = kcalDia.get(L.diaClave(dia)) || 0;
    const clases = [kc ? 'con' : '', off === diaOff ? 'sel' : '', off === 0 ? 'hoy' : ''].join(' ');
    return `<button type="button" class="${clases}" data-ir="${off}" ${off > 0 ? 'disabled' : ''} aria-label="${L.etiquetaDia(dia, new Date())}${kc ? ' · ' + L.miles(kc) + ' kcal' : ''}">` +
      `${letra}<b>${dia.getDate()}</b><i style="height:${kc ? 7 + Math.round(15 * Math.min(1, kc / ref)) : 7}px"></i></button>`;
  }).join(''));
  const kcal = L.sumar(ok, 'kcal');
  const ej = items.filter((i) => i.tipo === 'ejercicio' && L.diaClave(new Date(i.t)) === k).sort((a, b) => (a.t < b.t ? -1 : 1));
  const quemadas = L.sumar(ej.filter((i) => i.estado === 'ok'), 'kcal');
  const neta = meta && meta + quemadas; // como en MyFitnessPal: el ejercicio suma a lo que queda
  const sobre = !!meta && kcal > neta;
  $('#c-kcal').textContent = L.miles(kcal);
  $('#c-meta').textContent = L.miles(meta);
  $('#c-ej').textContent = L.miles(quemadas);
  $('#c-ecuacion').hidden = !meta;
  $('#c-barra').hidden = !meta;
  if (meta) {
    $('#c-barra i').style.width = Math.min(100, (100 * kcal) / neta) + '%';
    $('#c-barra').classList.toggle('negativo', sobre);
  }
  // con meta, la cifra grande es lo que queda (como «Restantes» en MyFitnessPal y Fitia); sin meta, lo comido
  $('#c-hero').textContent = L.miles(meta ? Math.abs(neta - kcal) : kcal);
  $('#c-hero').parentElement.classList.toggle('negativo', sobre);
  $('#c-hero-txt').textContent = meta ? (sobre ? 'sobre la meta' : 'quedan') : quemadas ? `+${L.miles(quemadas)} por ejercicio` : '';
  $('#c-macros').textContent = [
    !m && ok.length ? `P ${L.sumar(ok, 'p')} · C ${L.sumar(ok, 'c')} · G ${L.sumar(ok, 'g')}` : '', // con metas van en barras
    pend ? `${pend} sin estimar` : '',
  ].filter(Boolean).join(' · ');
  poner($('#c-ejercicio'), `<ul class="lista tarjeta"><li class="grupo"><span>Ejercicio</span><small>${quemadas ? '−' + L.miles(quemadas) : ''}</small></li>` +
    ej.map((i) => {
      const listo = i.estado === 'ok';
      return `<li class="${listo ? '' : i.estado === 'error' ? 'error' : 'pendiente'}" data-id="${i.id}"><span class="hora">${L.hora(new Date(i.t))}</span>` +
        `<span class="txt"><b>${esc(i.nombre || i.texto)}</b><small>${esc(listo ? (i.minutos ? i.minutos + ' min' : 'quemadas') : i.nota || 'estimando')}</small></span>` +
        `<span class="num">${listo ? '−' + L.miles(i.kcal) : '…'}</span></li>`;
    }).join('') + `<li class="agregar"><button type="button" data-ejercicio="1">${MAS} Agregar</button></li></ul>`);
  $('#c-metas').hidden = !m;
  $('#c-objetivo').hidden = !!m;
  $('#c-sugerir').hidden = !m;
  if (m) poner($('#c-metas'), [['Proteína', 'p'], ['Carbos', 'c'], ['Grasa', 'g']].map(([n, k]) => {
    const v = L.sumar(ok, k);
    const sobre = k !== 'p' && v > m[k] * 1.05; // pasarse de proteína no es problema
    return `<div${sobre ? ' class="sobre"' : ''}><span>${n}</span><b>${v}</b> / ${m[k]} g<i style="--p:${m[k] ? Math.min(100, (100 * v) / m[k]) : 0}%"></i></div>`;
  }).join(''));
  // fibra, azúcar y sodio: solo si hoy hay comidas que los traen (las anteriores a v33 no)
  const conMicros = ok.some((i) => (i.alimentos || []).some((a) => 'fib' in a));
  $('#c-micros').hidden = !conMicros;
  if (conMicros) {
    const [fib, azu, sod] = ['fib', 'azu', 'sod'].map((x) => L.sumar(ok, x));
    // referencias: fibra 14 g por 1.000 kcal, azúcar bajo el 10 % de las kcal, sodio bajo 2 g (OMS)
    const tope = (txt, malo) => (malo ? `<span class="sobre">${txt}</span>` : txt); // sobre el límite: en rojo (la cifra ya lo dice)
    const azuMax = Math.round((0.1 * (m?.kcal || 2000)) / 4);
    $('#c-micros').innerHTML = m
      ? `Fibra ${fib}/${Math.round((14 * m.kcal) / 1000)} g · ${tope(`Azúcar ${azu}/${azuMax} g`, azu > azuMax)} · ${tope(`Sodio ${L.kg1(sod / 1000)}/2 g`, sod > 2000)}`
      : `Fibra ${fib} g · ${tope(`Azúcar ${azu} g`, azu > azuMax)} · ${tope(`Sodio ${L.miles(sod)} mg`, sod > 2000)}`;
  }
  pintarAgua();
  poner($('#c-tiempos'), L.TIEMPOS.map((x) => `<button type="button" data-tiempo="${x}" aria-pressed="${x === tiempoVisto()}">${x}</button>`).join(''));
  pintarRecientes();
  const fila = (i) => {
    const porc = i.porcion && i.porcion !== 1 ? ` · ${L.fraccion(i.porcion)} porción` : '';
    const sub = i.estado === 'ok' ? `P${i.p} C${i.c} G${i.g}${porc}` : i.nota || 'estimando';
    const clase = i.estado === 'ok' ? '' : i.estado === 'error' ? 'error' : 'pendiente';
    const src = i.mini || (typeof i.foto === 'string' ? i.foto : '');
    const mini = src ? `<img class="miniatura" src="${esc(src)}" alt="" onerror="this.remove()">` : ''; // si no se puede mostrar, nada
    return `<li class="${clase}" data-id="${i.id}"><span class="hora">${L.hora(new Date(i.t))}</span>${mini}` +
      `<span class="txt"><b>${esc(i.nombre || i.texto || 'Foto')}</b><small>${esc(sub)}</small></span>` +
      `<span class="num">${i.estado === 'ok' ? L.miles(i.kcal) : '…'}</span></li>`;
  };
  // plan del día (solo hoy): se muestra en las comidas que aún no tienen nada anotado
  const planes = diaOff === 0 ? items.filter((i) => i.tipo === 'plan' && L.diaClave(new Date(i.t)) === k) : [];
  const filaPlan = (p) => `<li class="plan" data-plan="${p.id}"><span class="hora">Plan</span>` +
    `<span class="txt"><b>${esc(p.nombre)}</b><small>P${p.p} C${p.c} G${p.g} · toca para anotar</small></span><span class="num">${L.miles(p.kcal)}</span></li>`;
  // una tarjeta por comida del día, cada una con su subtotal y su «+ Agregar» (como en MyFitnessPal y Fitia)
  poner($('#c-lista'), L.TIEMPOS.map((t) => {
    const suyas = del.filter((i) => L.tiempoDe(i) === t);
    const plan = suyas.length ? [] : planes.filter((p) => p.tiempo === t);
    const sub = suyas.length ? L.miles(L.sumar(suyas.filter((i) => i.estado === 'ok'), 'kcal')) : '';
    // la estrella guarda la comida entera (2 o más cosas) para repetirla con un toque
    const guardar = suyas.filter((i) => i.estado === 'ok').length > 1
      ? `<button type="button" class="guardar-comida" data-guardar-t="${t}" aria-label="Guardar ${t.toLowerCase()} entero">${ESTRELLA}</button>` : '';
    return `<ul class="lista tarjeta"><li class="grupo"><span>${t}</span><small>${guardar}${sub}</small></li>` + suyas.map(fila).join('') + plan.map(filaPlan).join('') +
      `<li class="agregar"><button type="button" data-agregar="${t}" aria-label="Agregar a ${t.toLowerCase()}">${MAS} Agregar</button></li></ul>`;
  }).join(''));
}

const MAS = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>';
const ESTRELLA = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.8L12 16.8l-5.2 2.8 1-5.8-4.3-4.1 5.9-.8z"/></svg>';

// Agua del día que se mira: vasos de 250 ml (un registro por día). Siempre queda un vaso vacío para sumar otro.
const VASO = '<svg viewBox="0 0 18 22" aria-hidden="true"><path d="M2 2h14l-1.7 18H3.7z"/></svg>';
function pintarAgua() {
  const n = items.find((i) => i.id === 'agua-' + L.diaClave(diaVisto()))?.vasos || 0;
  poner($('#c-agua'), `<span>Agua<small>${(n * 0.25).toLocaleString('es-CL')} L</small></span><span class="vasos">` +
    Array.from({ length: Math.max(8, n + 1) }, (_, j) =>
      `<button type="button" data-vaso="${j + 1}"${j < n ? ' class="lleno"' : ''} aria-label="${j + 1} ${j ? 'vasos' : 'vaso'}" aria-pressed="${j < n}">${VASO}</button>`).join('') +
    '</span>');
}
async function ponerAgua(k) {
  const d = diaVisto();
  const id = 'agua-' + L.diaClave(d);
  const it = items.find((i) => i.id === id) || { id, tipo: 'agua', t: new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12).toISOString(), vasos: 0 };
  it.vasos = it.vasos === k ? k - 1 : k; // tocar el último lleno lo vacía
  await guardar(it);
  render();
}

// Cambia el contenido solo si cambió: un render en medio de un toque no reemplaza el botón (se perdía el toque).
const pintado = new WeakMap(); // no en un atributo: las miniaturas pesan cientos de KB
function poner(el, html) {
  if (pintado.get(el) === html) return false;
  pintado.set(el, html);
  el.innerHTML = html;
  return true;
}

// al escribir, las sugerencias pasan a ser lo ya anotado que coincide: repetirlo no gasta IA y anda sin internet
let copiable = null; // esa comida completa de un día anterior (chip «Desayuno de ayer»)
function pintarRecientes() {
  const el = $('#c-recientes');
  const buscar = $('#c-texto').value;
  const tv = tiempoVisto();
  const dia = diaVisto();
  const k = L.diaClave(dia);
  const yaHay = items.some((i) => i.tipo === 'comida' && L.diaClave(new Date(i.t)) === k && L.tiempoDe(i) === tv);
  copiable = buscar.trim() || yaHay ? null : L.comidaAnterior(items, dia, tv);
  let chip = '';
  if (copiable) {
    const d = new Date(copiable[0].t);
    const cuando = L.etiquetaDia(d, new Date()) === 'Ayer' ? 'de ayer' : 'del ' + L.diaCorto(d);
    chip = `<button type="button" data-copiar="1"><span>${tv} ${cuando}</span><small>${L.miles(L.sumar(copiable, 'kcal'))}</small></button>`;
  }
  // comidas guardadas de esta comida del día, primero (al buscar, las que coinciden)
  const q = L.normal(buscar);
  const guardadas = items.filter((i) => i.tipo === 'combo' && (q ? L.normal(i.nombre).includes(q) : i.tiempo === tv))
    .map((i) => `<button type="button" class="fav" data-combo="${i.id}"><span>${esc(i.nombre)}</span><small>${L.miles(i.kcal)}</small></button>`).join('');
  const favs = cfg.favoritos || [];
  if (poner(el, guardadas + chip + L.recientes(items, new Date(), 8, 'comida', buscar, tv, favs)
    .map((i) => `<button type="button" data-rep="${i.id}"${favs.includes(L.normal(i.nombre)) ? ' class="fav"' : ''}><span>${esc(i.nombre)}</span><small>${L.miles(i.kcal)}</small></button>`).join(''))) el.scrollLeft = 0;
}
$('#c-texto').addEventListener('input', pintarRecientes);

function renderGasto() {
  const ini = L.inicioSemana(new Date());
  ini.setDate(ini.getDate() + 7 * semOff);
  const fin = new Date(ini.getFullYear(), ini.getMonth(), ini.getDate() + 7);
  const sem = items
    .filter((i) => i.tipo === 'gasto' && new Date(i.t) >= ini && new Date(i.t) < fin)
    .sort((a, b) => (a.t > b.t ? -1 : 1));
  const gastado = L.sumar(sem, 'monto');
  const quedan = cfg.presupuesto - gastado;
  $('#g-semana').textContent = semOff === 0 ? 'Esta semana' : L.etiquetaSemana(ini);
  $('#g-sig').disabled = semOff >= 0;
  $('#g-quedan').textContent = L.pesos(Math.abs(quedan)); // pasado: en rojo y «sobre el presupuesto», como en Diario
  $('#g-presupuesto').textContent = L.pesos(cfg.presupuesto);
  $('#g-gastado').textContent = L.pesos(gastado);
  $('#g-quedan').classList.toggle('negativo', quedan < 0);
  $('#g-barra').classList.toggle('negativo', quedan < 0);
  $('#g-barra i').style.width = Math.max(0, cfg.presupuesto ? (100 * quedan) / cfg.presupuesto : 0) + '%'; // se vacía al gastar
  const diasQuedan = 7 - ((new Date().getDay() + 6) % 7); // hoy incluido: lunes 7 … domingo 1
  $('#g-de').textContent = (quedan < 0 ? 'sobre el presupuesto' : semOff !== 0 ? 'quedaron' : 'quedan') +
    (semOff === 0 && quedan > 0 && diasQuedan > 1 ? ` · ${L.pesos(quedan / diasQuedan)}/día` : '');
  poner($('#g-cats'), cfg.categorias.map((c) => `<button type="button" data-cat="${esc(c)}">${esc(c)}</button>`).join(''));
  const porCat = new Map();
  for (const i of sem) porCat.set(i.cat, (porCat.get(i.cat) || 0) + i.monto);
  poner($('#g-por-cat'), [...porCat].sort((a, b) => b[1] - a[1])
    .map(([c, m]) => `<div><span>${esc(c)}</span><b>${L.pesos(m)}</b><i style="--p:${Math.round((100 * m) / gastado)}%"></i></div>`).join(''));
  $('#g-cats').classList.toggle('listo', L.leerMonto($('#g-monto').value) > 0);
  if (poner($('#g-recientes'), L.recientes(items, new Date(), 6, 'gasto')
    .map((i) => `<button type="button" data-repg="${i.id}"><span>${esc(i.detalle || i.cat)}</span><small>${L.pesos(i.monto)}</small></button>`).join(''))) $('#g-recientes').scrollLeft = 0;
  const dias = new Map(); // sem viene del más nuevo al más viejo
  for (const i of sem) { const k = L.diaClave(new Date(i.t)); dias.set(k, [...(dias.get(k) || []), i]); }
  poner($('#g-lista'), sem.length
    ? [...dias.values()].map((lista) => `<ul class="lista tarjeta"><li class="grupo"><span>${L.etiquetaDia(new Date(lista[0].t), new Date())}</span>` +
        `<small>${L.pesos(L.sumar(lista, 'monto'))}</small></li>` + lista.map((i) =>
        `<li data-id="${i.id}"><span class="hora">${L.hora(new Date(i.t))}</span>` +
        `<span class="txt"><b>${esc(i.cat)}</b>${i.detalle ? `<small>${esc(i.detalle)}</small>` : ''}</span>` +
        `<span class="num">${L.pesos(i.monto)}</span></li>`).join('') + '</ul>').join('')
    : '<ul class="lista tarjeta"><li class="vacio">Sin gastos esta semana</li></ul>');
}

// ---------- progreso: peso, racha, últimos 7 días ----------
const ANCHO = 358; // viewBox de los gráficos (≈ px en el teléfono)
let puntosPeso = [];
let rango = 7; // días de las columnas y promedios (7 o 30), recordado
try { rango = Number(localStorage.getItem('rango')) === 30 ? 30 : 7; } catch {}
let columnas = [];

function renderProgreso() {
  const lista = L.registrosPeso(items);
  const ult = lista[lista.length - 1];
  $('#p-peso').innerHTML = ult ? `${L.kg1(ult.kg)} <small>kg</small>` : '— <small>kg</small>';
  $('#p-ultimo').textContent = ult ? L.etiquetaDia(new Date(ult.t), new Date()) : '';
  const dias = L.porDia(items, new Date(), rango);
  for (const b of document.querySelectorAll('[data-rango]')) b.setAttribute('aria-pressed', Number(b.dataset.rango) === rango);
  const con = dias.filter((x) => x.n);
  const prom = (k) => (con.length ? Math.round(L.sumar(con, k) / con.length) : 0);
  const m = metasActuales();
  const gr = L.gastoReal(items); // lo que de verdad gasta (si hay ~2 semanas de datos): manda sobre la fórmula
  const ritmo = con.length >= 3 ? L.ritmoCalorias(prom('kcal') - prom('ej'), gr?.kcal || m?.tdee) : null; // con 1–2 días engaña; el ejercicio resta
  const pesoMeta = cfg.perfil?.pesoMeta || 0;
  const hacia = L.haciaMeta(ult?.kg, pesoMeta, ritmo);
  const cambio = L.cambioPeso(lista, 30);
  $('#p-cambio').textContent = !ult ? 'Anota tu peso para ver cómo avanzas'
    : (cambio ? `${cambio.kg > 0 ? '+' : cambio.kg < 0 ? '−' : ''}${L.kg1(Math.abs(cambio.kg))} kg en ${cambio.dias} ${cambio.dias === 1 ? 'día' : 'días'}`
      : L.etiquetaDia(new Date(ult.t), new Date())) +
      (hacia ? (hacia.falta ? ` · faltan ${L.kg1(Math.abs(hacia.falta))} kg` : ' · meta alcanzada') : '');
  poner($('#p-grafico'), lista.length > 1 ? graficoPeso(lista, pesoMeta) : '');
  $('#p-grafico').toggleAttribute('hidden', lista.length < 2); // SVG no tiene .hidden
  const r = L.racha(items);
  // del período elegido (7 o 30 días), junto a su selector
  poner($('#p-stats'), [
    ['Promedio', con.length ? `<b>${L.miles(prom('kcal'))}</b> kcal` : '—'],
    ['Racha', `<b>${r}</b> ${r === 1 ? 'día' : 'días'}`],
    ['En la meta', m && con.length ? `<b>${L.diasEnMeta(dias, m.kcal)}</b> de ${con.length}` : '—'],
  ].map(([t, v]) => `<div><span>${t}</span>${v}</div>`).join(''));
  // hacia dónde va el peso: ritmo y proyección (el «si todos los días fueran como estos» de MyFitnessPal), meta y gasto real
  const filaP = (k, v) => `<div><span>${k}</span><b>${v}</b></div>`;
  const sem = (n) => `${n} ${n === 1 ? 'semana' : 'semanas'}`;
  poner($('#p-peso-tabla'), [
    ritmo != null ? filaP('A este ritmo', `${ritmo > 0 ? '+' : ritmo < 0 ? '−' : ''}${L.kg1(Math.abs(ritmo))} kg/sem`) : '',
    ritmo != null && ult ? filaP('En 5 semanas', `~${L.kg1(ult.kg + ritmo * 5)} kg`) : '',
    hacia ? filaP(`Meta ${L.kg1(pesoMeta)} kg`, !hacia.falta ? 'alcanzada' : hacia.semanas ? `en ~${sem(hacia.semanas)}` : '—') : '',
    gr ? filaP('Gasto real', `${L.miles(gr.kcal)} kcal/día` + (m?.tdee ? ` <small>fórmula ${L.miles(m.tdee)}</small>` : '')) : '',
  ].join(''));
  const sinPesar = ult ? Math.floor((Date.now() - new Date(ult.t)) / 864e5) : 0;
  $('#p-kg').placeholder = sinPesar >= 7 ? `Peso de hoy · último hace ${sinPesar} días` : 'Peso de hoy (kg)';
  poner($('#p-semana'), graficoSemana(dias, m?.kcal || 0));
  $('#p-semana').toggleAttribute('hidden', !con.length); // sin comidas en el período: solo el aviso, no ejes vacíos
  if (!resumiendo) { // el de hoy queda guardado: reabrir no vuelve a preguntar
    let res = null;
    try { res = JSON.parse(localStorage.getItem('resumen') || 'null'); } catch {}
    const hoy = res && res.dia === L.diaClave(new Date());
    $('#p-resumen-txt').hidden = !hoy;
    if (hoy) $('#p-resumen-txt').textContent = res.texto;
  }
  // promedios por día: macros con su parte de las kcal (vs. la meta), días dentro de la meta y agua
  const rep = L.reparto({ p: prom('p'), c: prom('c'), g: prom('g') });
  const repMeta = m && L.reparto(m);
  const vasos = dias.map((x) => items.find((i) => i.id === 'agua-' + L.diaClave(x.dia))?.vasos || 0).filter(Boolean);
  const fila = (k, v) => `<div><span>${k}</span><b>${v}</b></div>`;
  const macro = (k) => `${prom(k)} g/día` + (rep ? ` <small>${rep[k]} %${repMeta ? ' · meta ' + repMeta[k] + ' %' : ''}</small>` : '');
  poner($('#p-tabla'), con.length ? [
    fila('Días anotados', `${con.length} de ${rango}`),
    fila('Proteína', macro('p')),
    fila('Carbos', macro('c')),
    fila('Grasa', macro('g')),
    vasos.length ? fila('Agua', `${((vasos.reduce((s, v) => s + v, 0) / vasos.length) * 0.25).toLocaleString('es-CL', { maximumFractionDigits: 1 })} L/día`) : '',
  ].join('') : `<div><span>Sin comidas en los últimos ${rango} días</span></div>`);
}

// línea de peso (hasta 90 días), escala ajustada, tocar = ver ese registro
function graficoPeso(lista, meta = 0) {
  const H = 150, x0 = 30, x1 = ANCHO - 8, y0 = 8, y1 = H - 22;
  const fin = Date.now();
  let vis = lista.filter((p) => new Date(p.t) >= fin - 90 * 864e5);
  if (vis.length < 2) vis = lista.slice(-2);
  const t0 = Math.min(new Date(vis[0].t), fin - 7 * 864e5);
  const kgs = vis.map((p) => p.kg);
  // la meta entra en la escala solo si está cerca (si no, aplastaría la línea)
  const conMeta = meta > 0 && meta >= Math.min(...kgs) - 6 && meta <= Math.max(...kgs) + 6;
  if (conMeta) kgs.push(meta);
  let lo = Math.floor(Math.min(...kgs) - 0.5);
  let hi = Math.ceil(Math.max(...kgs) + 0.5);
  if (hi - lo < 2) { lo--; hi++; }
  const x = (t) => x0 + ((x1 - x0) * (new Date(t) - t0)) / (fin - t0);
  const y = (kg) => y0 + ((y1 - y0) * (hi - kg)) / (hi - lo);
  puntosPeso = vis.map((p) => [x(p.t), y(p.kg), p]);
  const grilla = [hi, lo].map((v) => `<line class="grilla" x1="${x0}" x2="${x1}" y1="${y(v)}" y2="${y(v)}"/><text x="${x0 - 6}" y="${y(v) + 4}" text-anchor="end">${v}</text>`).join('');
  const linea = `<polyline class="linea" points="${puntosPeso.map(([a, b]) => `${a.toFixed(1)},${b.toFixed(1)}`).join(' ')}"/>`;
  const marcas = (vis.length <= 31 ? puntosPeso : puntosPeso.slice(-1)).map(([a, b]) => `<circle class="punto" cx="${a.toFixed(1)}" cy="${b.toFixed(1)}" r="4"/>`).join('');
  const ejes = `<text x="${x0}" y="${H - 4}">${L.etiquetaDia(new Date(t0), new Date())}</text><text x="${x1}" y="${H - 4}" text-anchor="end">Hoy</text>`;
  const lineaMeta = conMeta ? `<line class="meta" x1="${x0}" x2="${x1}" y1="${y(meta)}" y2="${y(meta)}"/><text x="${x1}" y="${y(meta) - 4}" text-anchor="end">meta ${L.kg1(meta)}</text>` : '';
  return grilla + lineaMeta + linea + marcas + ejes;
}

// columnas de kcal de los últimos 7 días (hoy a la derecha), línea punteada = meta
function graficoSemana(dias, meta) {
  const H = 130, y0 = 14, y1 = H - 20, paso = ANCHO / dias.length, ancho = Math.min(26, paso * 0.6);
  const tope = Math.max(1, meta * 1.15, ...dias.map((x) => x.kcal));
  const y = (v) => y1 - ((y1 - y0) * v) / tope;
  columnas = dias.map((x, k) => [paso * k + paso / 2, x]);
  const barras = columnas.map(([cx, x]) => {
    if (!x.kcal) return '';
    const top = y(x.kcal), r = Math.min(4, ancho / 2, y1 - top), a = cx - ancho / 2, b = cx + ancho / 2;
    return `<path class="columna" d="M${a},${y1} V${top + r} Q${a},${top} ${a + r},${top} H${b - r} Q${b},${top} ${b},${top + r} V${y1} Z"/>`; // punta redondeada, base recta
  }).join('');
  const linea = meta ? `<line class="meta" x1="0" x2="${ANCHO}" y1="${y(meta)}" y2="${y(meta)}"/><text x="${ANCHO}" y="${y(meta) - 4}" text-anchor="end">meta ${L.miles(meta)}</text>` : '';
  // 7 días: la letra de cada uno; 30: el número cada 5 (contando desde hoy)
  const ult = dias.length - 1;
  const letras = columnas.map(([cx, x], k) => (dias.length <= 7 || (ult - k) % 5 === 0
    ? `<text x="${cx}" y="${H - 4}" text-anchor="middle"${k === ult ? ' class="hoy"' : ''}>${dias.length <= 7 ? 'DLMMJVS'[x.dia.getDay()] : x.dia.getDate()}</text>` : '')).join('');
  return `<line class="grilla" x1="0" x2="${ANCHO}" y1="${y1}" y2="${y1}"/>` + barras + linea + letras;
}

// tocar un gráfico: el punto o la columna más cercana, con su valor
function cercano(e, svg, lista) {
  const r = svg.getBoundingClientRect();
  const xs = ((e.clientX - r.left) * ANCHO) / r.width;
  return lista.reduce((m, p) => (!m || Math.abs(p[0] - xs) < Math.abs(m[0] - xs) ? p : m), null);
}
$('#p-grafico').addEventListener('click', (e) => {
  const p = cercano(e, e.currentTarget, puntosPeso);
  if (p) $('#p-detalle').innerHTML = `${L.etiquetaDia(new Date(p[2].t), new Date())} · ${L.kg1(p[2].kg)} kg` +
    `<button type="button" class="enlace en-linea" data-borrar-peso="${esc(p[2].id)}">Borrar</button>`; // por si se anotó mal
});
$('#p-semana').addEventListener('click', (e) => {
  const c = cercano(e, e.currentTarget, columnas);
  if (!c) return;
  const x = c[1];
  $('#p-dia').textContent = `${L.etiquetaDia(x.dia, new Date())} · ` + (x.n ? `${L.miles(x.kcal)} kcal · P ${x.p} C ${x.c} G ${x.g}` : 'nada anotado');
});

async function borrarPeso(id) {
  const it = items.find((i) => i.id === id);
  if (!it) return;
  await borrar(it);
  $('#p-detalle').textContent = '';
  espejoAjustes();
  render();
  aviso(`${L.kg1(it.kg)} kg borrado`, 5000, ['Deshacer', async () => { await guardar(it); espejoAjustes(); render(); }]);
}

// resumen de la semana con IA (qué hizo bien, qué mejorar, un consejo)
let resumiendo = false;
$('#p-resumen').addEventListener('click', async () => {
  const el = $('#p-resumen-txt');
  el.hidden = false;
  if (!cfg.clave) { el.textContent = 'Falta la clave de OpenRouter (Ajustes)'; return; }
  if (!navigator.onLine) { el.textContent = 'Sin conexión'; return; }
  if (resumiendo) return;
  resumiendo = true;
  el.textContent = 'Pensando…';
  const lista = L.registrosPeso(items);
  const ctx = L.contextoSemana({ dias: L.porDia(items, new Date(), 7), m: metasActuales(), cambio: L.cambioPeso(lista, 7),
    racha: L.racha(items), kg: lista[lista.length - 1]?.kg || 0, pesoMeta: cfg.perfil?.pesoMeta || 0 });
  try {
    const texto = L.leerRespuesta(await pedirIA(L.cuerpoPregunta({ pregunta: L.PREGUNTA_SEMANA, contexto: ctx })));
    el.textContent = texto;
    try { localStorage.setItem('resumen', JSON.stringify({ dia: L.diaClave(new Date()), texto })); } catch {}
  } catch (e) {
    el.textContent = e.nota || 'No se pudo: ' + motivo(e);
  } finally {
    resumiendo = false;
  }
});

// un peso por día: anotar de nuevo hoy corrige el de hoy
async function anotarPeso(kg) {
  const hoy = L.diaClave(new Date());
  const it = items.find((i) => i.tipo === 'peso' && L.diaClave(new Date(i.t)) === hoy) || { id: crypto.randomUUID(), tipo: 'peso' };
  Object.assign(it, { t: new Date().toISOString(), kg });
  await guardar(it);
  espejoAjustes(); // la meta depende del peso
  render();
}
$('#p-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const kg = Math.round(numero($('#p-kg').value) * 10) / 10;
  if (!(kg >= 20 && kg <= 400)) { aviso('Escribe tu peso en kg, ej. 72,5'); return; }
  $('#p-kg').value = '';
  document.activeElement.blur();
  await anotarPeso(kg);
  aviso(`${L.kg1(kg)} kg anotado`);
});

// ---------- estimación de calorías (cola: espera internet si no hay) ----------
const aDataURL = (blob) => new Promise((ok, mal) => {
  const r = new FileReader();
  r.onload = () => ok(r.result);
  r.onerror = () => mal(r.error);
  r.readAsDataURL(blob);
});

async function achicar(archivo) {
  const url = URL.createObjectURL(archivo);
  try {
    // onload en vez de img.decode(): decode() falla con fotos grandes en algunos Safari
    const img = await new Promise((ok, mal) => {
      const i = new Image();
      i.onload = () => ok(i);
      i.onerror = () => mal(new Error('no se pudo abrir la imagen'));
      i.src = url;
    });
    const k = Math.min(1, 1024 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * k);
    c.height = Math.round(img.naturalHeight * k);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    // texto (data URL), no Blob: Safari en iPhone falla al guardar Blobs en IndexedDB
    const url64 = c.toDataURL('image/jpeg', 0.75);
    if (!url64.startsWith('data:image/jpeg')) throw new Error('no se pudo achicar');
    // miniatura cuadrada (centro) que queda en el diario cuando la foto grande se borra (~8 KB)
    const m = document.createElement('canvas');
    const lado = Math.min(img.naturalWidth, img.naturalHeight);
    m.width = m.height = 128;
    m.getContext('2d').drawImage(img, (img.naturalWidth - lado) / 2, (img.naturalHeight - lado) / 2, lado, lado, 0, 0, 128, 128);
    return { foto: url64, mini: m.toDataURL('image/jpeg', 0.7) };
  } finally {
    URL.revokeObjectURL(url);
  }
}

// Código leído con el escáner que quedó esperando internet: solo Open Food Facts, sin IA ni clave.
const soloCodigo = (it) => it.codigo && !it.foto && !it.correccion;
async function buscarProducto(codigo) {
  const r = await fetch(L.urlOFF(codigo), { signal: AbortSignal.timeout(8000) });
  if (!r.ok && r.status !== 404) throw new Error('Open Food Facts ' + r.status); // 404 = no lo tiene
  return L.deCodigo(codigo, await r.json().catch(() => ({})));
}

// Llamada a OpenRouter. Lanza { nota, final }: final = no sirve reintentar sola (queda en rojo hasta Reintentar).
async function pedirIA(cuerpo) {
  let r;
  try {
    r = await fetch(L.URL_API, {
      method: 'POST',
      headers: { Authorization: `Bearer ${cfg.clave}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(cuerpo),
      signal: AbortSignal.timeout(30000),
    });
  } catch {
    throw { nota: 'sin conexión' };
  }
  if (r.status === 402) {
    // «in_flight»: hay saldo, pero no para varias a la vez; se reintenta sola. Lo demás es saldo agotado.
    const j = await r.json().catch(() => ({}));
    if (/in_flight/.test(j.error?.metadata?.reason || '')) throw { nota: 'reintentando' };
    throw { nota: 'sin saldo en OpenRouter', final: true };
  }
  if (r.status === 401 || r.status === 403) throw { nota: 'clave inválida', final: true };
  if (r.status >= 400 && r.status < 500 && r.status !== 408 && r.status !== 429) {
    // con el motivo: si un día retiran el modelo, la fila lo dice en vez de un «error 400» mudo
    const msg = String((await r.json().catch(() => ({}))).error?.message || '').slice(0, 80);
    throw { nota: `error ${r.status}${msg ? ' · ' + msg : ''}`, final: true };
  }
  if (!r.ok) throw { nota: 'reintentando' };
  return r.json().catch(() => { throw { nota: 'respuesta inválida', final: true }; });
}

async function estimar(it) {
  if (soloCodigo(it)) {
    let est;
    try { est = await buscarProducto(it.codigo); } catch { throw { nota: 'sin conexión' }; }
    if (!est) throw { nota: 'no está en Open Food Facts', final: true }; // Corregir con texto lo estima la IA
    return est;
  }
  const ejercicio = it.tipo === 'ejercicio';
  const imagen = typeof it.foto === 'string' ? it.foto : it.foto ? await aDataURL(it.foto) : null; // Blob = versiones antiguas
  const anterior = it.kcal == null ? '' : ejercicio ? `${it.nombre} · ${it.minutos} min · ${it.kcal} kcal` : L.describir(it);
  const cuerpo = ejercicio
    ? L.cuerpoEjercicio({ texto: it.texto, kg: pesoActual(), anterior, correccion: it.correccion })
    : L.cuerpoEstimacion({ texto: it.texto, imagen, anterior, correccion: it.correccion });
  const resp = await pedirIA(cuerpo);
  let est;
  try {
    est = (ejercicio ? L.leerEjercicio : L.leerEstimacion)(resp);
  } catch {
    throw { nota: 'respuesta inválida', final: true };
  }
  if (ejercicio || !est.codigo) return est;
  try { // si Open Food Facts no responde o no tiene el producto, queda lo de la IA
    const off = await fetch(L.urlOFF(est.codigo), { signal: AbortSignal.timeout(8000) });
    return (off.ok && L.conOFF(est, await off.json())) || est;
  } catch {
    return est;
  }
}

let ocupado = false;
async function procesarCola() {
  if (ocupado) return;
  ocupado = true;
  const vistos = new Set();
  try {
    for (;;) { // vuelve a buscar en cada vuelta: toma lo que se anotó mientras otra estimaba
      const it = items.find((i) => (i.tipo === 'comida' || i.tipo === 'ejercicio') && i.estado === 'pendiente' && !vistos.has(i));
      if (!it) break;
      vistos.add(it);
      if (!it.foto && !it.texto && !it.correccion) { Object.assign(it, { estado: 'error', nota: 'sin foto ni texto' }); await guardar(it); continue; }
      if (!cfg.clave && !soloCodigo(it)) { it.nota = 'falta la clave (ajustes)'; continue; }
      if (!navigator.onLine) { it.nota = 'sin conexión'; continue; }
      it.nota = 'estimando';
      render();
      try {
        const est = await estimar(it);
        if (it.estado !== 'pendiente') continue; // la persona la guardó a mano mientras estimaba: manda lo suyo
        Object.assign(it, est, { estado: 'ok', nota: '' });
        delete it.foto; // la foto solo sirve para estimar; corregir usa la estimación anterior
        delete it.correccion;
        delete it.detalle; // formato antiguo: ahora va en alimentos
      } catch (e) {
        it.nota = e.nota || 'sin conexión';
        if (e.final) it.estado = 'error';
      }
      if (items.includes(it)) await guardar(it); // si la borraron mientras estimaba, no revivirla
    }
  } finally {
    ocupado = false;
    render();
  }
}

function nuevaHora() {
  const t = new Date();
  t.setDate(t.getDate() + diaOff); // anotar en el día que se está mirando
  return t.toISOString();
}

// ---------- eventos ----------
document.addEventListener('click', (e) => {
  const b = e.target.closest('button, li[data-id], li[data-plan]');
  if (!b) return;
  if (b.closest('#c-recientes')) $('#agregar').close(); // repetir desde la hoja: se cierra para ver dónde quedó
  if (b.dataset.tab) { irA(b.dataset.tab); scrollTo(0, 0); }
  else if (b.dataset.agregar) abrirAgregar(b.dataset.agregar);
  else if (b.dataset.cerrar) $('#' + b.dataset.cerrar).close();
  else if (b.dataset.mas) mas(b.dataset.mas);
  else if (b.id === 'abrir-mas') $('#mas').showModal();
  else if (b.dataset.dia) { diaOff = Math.min(0, diaOff + Number(b.dataset.dia)); render(); }
  else if (b.dataset.sem) { semOff = Math.min(0, semOff + Number(b.dataset.sem)); render(); }
  else if (b.dataset.cat) anotarGasto(b.dataset.cat);
  else if (b.dataset.rep) repetir(b.dataset.rep);
  else if (b.dataset.repg) repetirGasto(b.dataset.repg);
  else if (b.dataset.tiempo) { tiempoElegido = b.dataset.tiempo; render(); }
  else if (b.dataset.copiar) copiarComida(copiable);
  else if (b.dataset.vaso) ponerAgua(Number(b.dataset.vaso));
  else if (b.dataset.ejercicio) abrirEjercicio();
  else if (b.dataset.borrarPeso) borrarPeso(b.dataset.borrarPeso);
  else if (b.dataset.plan) anotarPlan(b.dataset.plan);
  else if (b.dataset.rango) {
    rango = Number(b.dataset.rango);
    try { localStorage.setItem('rango', rango); } catch {}
    $('#p-dia').textContent = '';
    render();
  }
  else if (b.dataset.guardarT) guardarComida(b.dataset.guardarT);
  else if (b.dataset.combo) anotarCombo(b.dataset.combo);
  else if (b.dataset.quitarCombo) quitarCombo(b.dataset.quitarCombo);
  else if (b.dataset.quitarCat) { const l = catsAj(); l.splice(Number(b.dataset.quitarCat), 1); pintarCats(l); }
  else if (b.dataset.ir) { diaOff = Number(b.dataset.ir); render(); }
  else if (b.dataset.hoy) { if (b.dataset.hoy === 'c') diaOff = 0; else semOff = 0; render(); }
  else if (b.dataset.id) abrirEditar(b.dataset.id);
});

function irA(t) { tab = t; try { localStorage.setItem('tab', tab); } catch {} render(); }
// hoja «Agregar»: t = la comida de la tarjeta; null = la de la hora (desde el «+»)
function abrirAgregar(t) {
  tiempoElegido = t;
  render();
  $('#agregar').showModal();
}
// menú «+», como el de MyFitnessPal: anotar cualquier cosa desde cualquier pestaña
function mas(que) {
  $('#mas').close();
  if (que === 'peso') { irA('progreso'); scrollTo(0, 0); $('#p-kg').focus(); return; }
  if (que === 'gasto') { semOff = 0; irA('gasto'); scrollTo(0, 0); $('#g-monto').focus(); return; }
  irA('comida');
  if (que === 'comida') abrirAgregar(null);
  else if (que === 'codigo') { tiempoElegido = null; abrirEscaner(); }
  else if (que === 'ejercicio') abrirEjercicio();
  else if (que === 'agua') {
    const n = items.find((i) => i.id === 'agua-' + L.diaClave(diaVisto()))?.vasos || 0;
    ponerAgua(n + 1).then(() => aviso(`Agua: ${((n + 1) * 0.25).toLocaleString('es-CL')} L`, 4000, ['Deshacer', () => ponerAgua(n + 1)])); // el mismo vaso de nuevo lo vacía
  }
}
// tocar fuera de la hoja la cierra (las de editar no: ahí se perdería lo escrito)
for (const d of [$('#mas'), $('#agregar')]) d.addEventListener('click', (e) => {
  const r = d.getBoundingClientRect();
  if (e.target === d && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)) d.close();
});

// deslizar hacia la derecha = día (o semana) anterior; las filas de sugerencias tienen su propio desplazamiento
let toque = null;
document.addEventListener('touchstart', (e) => {
  const t = e.touches[0];
  toque = e.touches.length === 1 && !e.target.closest('.recientes, dialog, input') ? { x: t.clientX, y: t.clientY } : null;
}, { passive: true });
document.addEventListener('touchend', (e) => {
  if (!toque) return;
  const t = e.changedTouches[0];
  const dx = t.clientX - toque.x;
  const dy = t.clientY - toque.y;
  toque = null;
  if (Math.abs(dx) < 60 || Math.abs(dx) < 2 * Math.abs(dy)) return;
  const antes = diaOff + semOff;
  if (tab === 'comida') diaOff = Math.min(0, diaOff + (dx > 0 ? -1 : 1));
  else if (tab === 'gasto') semOff = Math.min(0, semOff + (dx > 0 ? -1 : 1));
  if (diaOff + semOff === antes) return; // ya en hoy: nada que mover
  render();
  // el contenido entra desde el lado hacia donde se deslizó, para que se note el cambio de día
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches)
    $('#' + tab).animate([{ transform: `translateX(${dx > 0 ? -28 : 28}px)`, opacity: 0.3 }, { transform: 'none', opacity: 1 }], { duration: 180, easing: 'ease-out' });
});

$('#c-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const texto = $('#c-texto').value.trim();
  if (!texto) return;
  $('#agregar').close(); // se ve la fila nueva en su tarjeta
  const n = L.kcalRapidas(texto);
  if (n) { // solo un número: esas kcal, sin IA ni internet
    const t = nuevaHora();
    const it = { id: crypto.randomUUID(), tipo: 'comida', t, tiempo: tiempoNuevo(t), estado: 'ok', nota: '', rapido: true,
      nombre: 'Calorías rápidas', alimentos: [{ nombre: 'Calorías rápidas', gramos: 0, kcal: n, p: 0, c: 0, g: 0, q: 1 }], porcion: 1 };
    Object.assign(it, L.totales(it));
    $('#c-texto').value = '';
    await guardar(it);
    render();
    aviso(`${L.miles(n)} kcal anotadas`, 4000, ['Deshacer', async () => { await borrar(it); render(); }]);
    return;
  }
  const igual = L.yaAnotado(items, texto);
  if (igual) return repetir(igual.id); // ya se anotó tal cual: mismas cifras, al tiro y sin internet
  $('#c-texto').value = '';
  const t = nuevaHora();
  await guardar({ id: crypto.randomUUID(), tipo: 'comida', t, tiempo: tiempoNuevo(t), texto, estado: 'pendiente', nota: 'estimando' });
  render();
  procesarCola();
});

// Copia de una comida ya estimada: sus alimentos y porción, sin IA (funciona sin internet).
function copiaDe(o, t, tiempo) {
  const it = { id: crypto.randomUUID(), tipo: 'comida', t, tiempo, estado: 'ok', nota: '', nombre: o.nombre,
    alimentos: structuredClone(L.alimentosDe(o)), porcion: o.porcion || 1 };
  if (o.codigo) it.codigo = o.codigo; // para que un nuevo escaneo lo encuentre
  if (o.mini) it.mini = o.mini;
  return Object.assign(it, L.totales(it));
}

async function repetir(id) {
  const o = items.find((i) => i.id === id);
  if (!o) return;
  const t = nuevaHora();
  const it = copiaDe(o, t, tiempoNuevo(t));
  $('#c-texto').value = ''; // si venía de buscar
  document.activeElement.blur();
  await guardar(it);
  render();
  const otroDia = diaOff ? ' · ' + L.etiquetaDia(new Date(it.t), new Date()).toLowerCase() : ''; // que no se anote en otro día sin notarlo
  aviso(`${it.nombre} · ${L.miles(it.kcal)} kcal${otroDia}`, 4000, ['Deshacer', async () => { await borrar(it); render(); }]);
}

// ---------- comidas guardadas («Mis comidas»): una comida entera que se repite con un toque ----------
async function guardarComida(tiempo) {
  const k = L.diaClave(diaVisto());
  const partes = items.filter((i) => i.tipo === 'comida' && i.estado === 'ok' && L.diaClave(new Date(i.t)) === k && L.tiempoDe(i) === tiempo)
    .sort((a, b) => (a.t < b.t ? -1 : 1));
  const nombre = partes.map((p) => p.nombre).join(' + ').slice(0, 60);
  if (items.some((i) => i.tipo === 'combo' && i.nombre === nombre)) { aviso('Ya estaba guardada'); return; }
  const combo = { id: crypto.randomUUID(), tipo: 'combo', t: new Date().toISOString(), tiempo, nombre, kcal: L.sumar(partes, 'kcal'),
    partes: partes.map((p) => ({ nombre: p.nombre, alimentos: structuredClone(L.alimentosDe(p)), porcion: p.porcion || 1 })) };
  await guardar(combo);
  render();
  aviso(`Guardada: ${tiempo.toLowerCase()} con ${partes.length} cosas`, 4000, ['Deshacer', async () => { await borrar(combo); render(); }]);
}
async function anotarCombo(id) {
  const c = items.find((i) => i.id === id);
  if (!c) return;
  const t = nuevaHora();
  const tiempo = tiempoElegido || c.tiempo; // donde se está anotando; sin elegir, donde se guardó
  const nuevos = c.partes.map((p) => copiaDe(p, t, tiempo));
  $('#c-texto').value = '';
  for (const it of nuevos) await guardar(it);
  render();
  aviso(`${c.nombre.slice(0, 40)} · ${L.miles(L.sumar(nuevos, 'kcal'))} kcal`, 4000,
    ['Deshacer', async () => { for (const it of nuevos) await borrar(it); render(); }]);
}
async function quitarCombo(id) {
  const c = items.find((i) => i.id === id);
  if (!c) return;
  await borrar(c);
  pintarCombos();
  render();
}
// lista para quitarlas, en Ajustes
function pintarCombos() {
  const combos = items.filter((i) => i.tipo === 'combo');
  $('#combos').innerHTML = combos.length ? '<div class="grupo-t">Comidas guardadas</div><div class="bloque">' + combos.map((c) =>
    `<div class="combo"><span>${esc(c.nombre)} <small>${c.tiempo} · ${L.miles(c.kcal)} kcal</small></span>` +
    `<button type="button" class="enlace" data-quitar-combo="${c.id}">Quitar</button></div>`).join('') + '</div>' : '';
}

// Toda una comida de otro día (chip «Desayuno de ayer»): cada cosa a su misma hora, en el día que se mira.
async function copiarComida(lista) {
  if (!lista) return;
  const dia = diaVisto();
  const nuevos = lista.map((o) => {
    const t = new Date(o.t);
    t.setFullYear(dia.getFullYear(), dia.getMonth(), dia.getDate());
    return copiaDe(o, new Date(Math.min(t, Date.now())).toISOString(), L.tiempoDe(o)); // no en el futuro
  });
  for (const it of nuevos) await guardar(it);
  render();
  aviso(`${L.tiempoDe(lista[0])} · ${L.miles(L.sumar(nuevos, 'kcal'))} kcal`, 4000,
    ['Deshacer', async () => { for (const it of nuevos) await borrar(it); render(); }]);
}

async function repetirGasto(id) {
  const o = items.find((i) => i.id === id);
  if (!o) return;
  const g = { id: crypto.randomUUID(), tipo: 'gasto', t: new Date().toISOString(), monto: o.monto, cat: o.cat, detalle: o.detalle || '' };
  await guardar(g);
  semOff = 0;
  render();
  aviso(`${L.pesos(g.monto)} · ${g.cat}`, 4000, ['Deshacer', async () => { await borrar(g); render(); }]);
}

// Galería: varias fotos a la vez, cada una a la hora en que se sacó (para anotar el día completo en la noche).
async function fotoElegida(e) {
  $('#agregar').close();
  const galeria = e.target.id === 'c-foto-galeria';
  const fotos = [];
  for (const archivo of e.target.files) fotos.push([archivo, galeria ? await horaDeFoto(archivo) : null]);
  const nueva = fotos.map((f) => f[1]).filter(Boolean).sort((a, b) => b - a)[0];
  if (nueva) { // mostrar el día de la foto más nueva
    const dia = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate());
    diaOff = Math.min(0, Math.round((dia(nueva) - dia(new Date())) / 864e5));
  }
  for (const [archivo, h] of fotos) await unaFoto(archivo, h ? h.toISOString() : nuevaHora());
  e.target.value = ''; // recién ahora: en Safari limpiar antes puede invalidar el archivo de la cámara
}

// Hora EXIF solo si es de hoy o ayer: una foto más vieja (una etiqueta de la semana pasada) se anota como siempre.
// Sin EXIF (iOS a veces lo borra al convertir HEIC), la fecha del archivo, si no es la de recién (= momento de elegirla).
async function horaDeFoto(archivo) {
  try {
    const mod = archivo.lastModified < Date.now() - 2 * 60e3 ? new Date(archivo.lastModified) : null;
    const h = L.horaExif(await archivo.slice(0, 1 << 17).arrayBuffer()) || mod;
    const ayer = new Date();
    ayer.setHours(0, 0, 0, 0);
    ayer.setDate(ayer.getDate() - 1);
    return h && h >= ayer && h <= Date.now() + 6e4 ? h : null;
  } catch {
    return null;
  }
}

async function unaFoto(archivo, t) {
  // la fila aparece al tiro; 'preparando' no lo toma la cola hasta tener la foto
  const it = { id: crypto.randomUUID(), tipo: 'comida', t, tiempo: tiempoNuevo(t), estado: 'preparando', nota: 'preparando foto' };
  await guardar(it);
  render();
  try {
    Object.assign(it, await achicar(archivo));
  } catch (err) {
    try { it.foto = await aDataURL(archivo); } // sin achicar: Gemini acepta la original (incluso HEIC), solo pesa más
    catch (err2) { Object.assign(it, { estado: 'error', nota: 'no se pudo leer la foto: ' + motivo(err2) }); await guardar(it); render(); return; }
    it.nota = 'foto original (' + err.message + ')';
  }
  if (!items.includes(it)) return;
  Object.assign(it, { estado: 'pendiente', nota: 'estimando' });
  await guardar(it);
  render();
  procesarCola();
}
$('#c-foto').addEventListener('change', fotoElegida);
$('#c-foto-galeria').addEventListener('change', fotoElegida);

// ---------- código de barras: se lee en el teléfono (zxing) y va directo a Open Food Facts, sin IA ----------
let lector; // ~1 MB: se carga al primer escaneo y queda en la caché (sirve sin internet)
const cargarLector = () => (lector ||= import('./vendor/zxing/reader/index.js').then((m) => {
  m.prepareZXingModule({ overrides: { locateFile: (f) => new URL('vendor/zxing/' + f, location.href).href } }); // no desde jsDelivr
  return m;
}).catch((e) => { lector = null; throw e; }));

async function abrirEscaner() {
  $('#agregar').close();
  const dlg = $('#escaner');
  const video = dlg.querySelector('video');
  const estado = (txt) => { $('#esc-estado').textContent = txt; };
  const turno = (abrirEscaner.turno = (abrirEscaner.turno || 0) + 1); // cerrar y abrir rápido no deja dos cámaras
  estado('Apunta al código de barras');
  $('#esc-sin').hidden = true;
  dlg.showModal();
  let m, stream;
  try { // resolución alta: sin pedirla, el iPhone entrega 640×480 y un código chico no se lee
    [m, stream] = await Promise.all([cargarLector(), navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false })]);
  } catch (e) {
    estado(e.name === 'NotAllowedError' ? 'Sin permiso para la cámara: actívalo en Ajustes del iPhone → Safari → Cámara' : 'No se pudo abrir la cámara: ' + motivo(e));
    return;
  }
  const parar = () => { stream.getTracks().forEach((t) => t.stop()); video.srcObject = null; };
  if (!dlg.open || turno !== abrirEscaner.turno) return parar();
  let vivo = true;
  dlg.addEventListener('close', () => { vivo = false; parar(); }, { once: true });
  video.srcObject = stream;
  await video.play().catch(() => {});
  const c = document.createElement('canvas');
  const g = c.getContext('2d', { willReadFrequently: true });
  while (vivo) {
    const w = video.videoWidth;
    const h = video.videoHeight;
    if (w) { // mitad del medio (en torno a la línea roja): más rápido que el cuadro entero y no exige apuntar justo
      const k = Math.min(1, 1280 / w);
      c.width = Math.round(w * k);
      c.height = Math.round((h / 2) * k);
      g.drawImage(video, 0, h / 4, w, h / 2, 0, 0, c.width, c.height);
      let r;
      try {
        [r] = await m.readBarcodes(g.getImageData(0, 0, c.width, c.height), { formats: ['EAN13', 'EAN8', 'UPCA'], maxNumberOfSymbols: 1 });
      } catch (e) { estado('No se pudo leer: ' + motivo(e)); return; }
      if (vivo && r && L.eanValido(r.text)) {
        vivo = false;
        parar();
        return codigoLeido(r.text, estado);
      }
    }
    await new Promise((ok) => setTimeout(ok, 80));
  }
}

async function codigoLeido(codigo, estado) {
  const dlg = $('#escaner');
  const ya = items.filter((i) => i.tipo === 'comida' && i.estado === 'ok' && i.codigo === codigo).sort((a, b) => (a.t < b.t ? -1 : 1)).pop();
  if (ya) { dlg.close(); return repetir(ya.id); } // ya escaneado: al tiro, sin internet y con la última porción
  const t = nuevaHora();
  const it = { id: crypto.randomUUID(), tipo: 'comida', t, tiempo: tiempoNuevo(t), codigo, texto: 'Código ' + codigo, estado: 'pendiente', nota: 'sin conexión' };
  estado('Buscando ' + codigo + '…');
  let est;
  try {
    if (!navigator.onLine) throw new Error('sin internet'); // sin esperar a que falle
    est = await buscarProducto(codigo);
  } catch { // sin internet (u Open Food Facts caído): queda anotado y se busca solo después
    dlg.close();
    await guardar(it);
    render();
    aviso(navigator.onLine ? 'Open Food Facts no responde: se reintenta solo' : 'Sin internet: se busca al volver', 4000);
    return;
  }
  if (!est) { estado('No está en Open Food Facts'); $('#esc-sin').hidden = false; return; }
  dlg.close();
  Object.assign(it, est, { estado: 'ok', nota: '' });
  await guardar(it);
  render();
  aviso(`${it.nombre} · ${L.miles(it.kcal)} kcal`, 4000, ['Deshacer', async () => { await borrar(it); render(); }]);
}
$('#c-escanear').addEventListener('click', abrirEscaner);
$('#c-foto-etiqueta').addEventListener('change', (e) => { $('#escaner').close(); fotoElegida(e); });

$('#g-monto').addEventListener('input', (e) => {
  const n = L.leerMonto(e.target.value);
  e.target.value = n ? L.miles(n) : '';
  $('#g-cats').classList.toggle('listo', n > 0);
});

async function anotarGasto(cat) {
  const monto = L.leerMonto($('#g-monto').value);
  if (!monto) { $('#g-monto').focus(); return; }
  const g = { id: crypto.randomUUID(), tipo: 'gasto', t: new Date().toISOString(), monto, cat, detalle: $('#g-detalle').value.trim() };
  $('#g-monto').value = ''; // antes de guardar: un doble toque no anota dos veces
  $('#g-detalle').value = '';
  document.activeElement.blur();
  await guardar(g);
  semOff = 0;
  render();
  aviso(`${L.pesos(monto)} · ${cat}`, 4000, ['Deshacer', async () => { await borrar(g); render(); }]);
}

// ---------- «¿Qué como?»: 3 ideas para la comida elegida con lo que queda del día; tocar una = anotarla (ya viene estimada) ----------
let sugeridas = null; // las últimas { clave, lista }: reabrir no vuelve a preguntar
async function abrirSugerencias(otras = false) {
  const m = metasActuales();
  if (!m) return;
  const tv = tiempoVisto();
  const k = L.diaClave(diaVisto());
  const delDia = items.filter((i) => i.estado === 'ok' && L.diaClave(new Date(i.t)) === k);
  const comidas = delDia.filter((i) => i.tipo === 'comida');
  const comido = { kcal: L.sumar(comidas, 'kcal'), p: L.sumar(comidas, 'p'), c: L.sumar(comidas, 'c'), g: L.sumar(comidas, 'g') };
  const obj = L.objetivoComida(m, comido, tv, L.sumar(delDia.filter((i) => i.tipo === 'ejercicio'), 'kcal'));
  const dlg = $('#editar');
  const f = dlg.querySelector('form');
  dlg.onclose = null; // lo que dejó otra ventana no debe correr aquí
  f.onkeydown = (e) => { // Intro en la pregunta = preguntar (si no, cerraría la ventana)
    if (e.key !== 'Enter' || e.isComposing || e.target.name !== 'pregunta') return;
    e.preventDefault();
    preguntar(e.target.value.trim(), f.querySelector('.respuesta'));
  };
  f.innerHTML = '<div class="cabeza-hoja"><button value="">Cerrar</button><h2>¿Qué como?</h2><span></span></div>' +
    `<div class="grupo-t titulo">Ideas para ${tv.toLowerCase()}${obj ? ` · ~${L.miles(obj.kcal)} kcal` : ''}</div>` +
    '<div class="bloque"><ul class="lista sugerencias"></ul>' + (obj ? '<button type="button" class="enlace" data-otras="1">Otras ideas</button>' : '') + '</div>' +
    (diaOff === 0 ? `<div class="grupo-t">Plan del día</div><div class="bloque"><button type="button" class="boton-ancho" data-plan-dia="1">${
      planesDeHoy().length ? 'Quitar plan' : 'Armar el plan de hoy'}</button></div>` : '') +
    '<div class="grupo-t">Pregúntale a la IA</div><div class="bloque">' +
    '<input name="pregunta" placeholder="ej. ¿me alcanza para una pizza?" autocomplete="off" enterkeyhint="send" aria-label="Pregunta al nutricionista">' +
    '<p class="respuesta" hidden></p></div>';
  const ul = f.querySelector('ul');
  const lugar = (txt) => { ul.innerHTML = `<li class="vacio">${esc(txt)}</li>`; };
  f.onclick = (e) => {
    if (e.target.closest('[data-otras]')) return abrirSugerencias(true);
    if (e.target.closest('[data-plan-dia]')) return planesDeHoy().length ? quitarPlan(dlg) : planificarDia(dlg, lugar);
    const li = e.target.closest('[data-sug]');
    if (!li || !sugeridas) return;
    dlg.close();
    anotarSugerencia(sugeridas.lista[li.dataset.sug]);
  };
  if (!dlg.open) dlg.showModal();
  if (!obj) return lugar('Ya no te queda para esta comida');
  const clave = `${k}|${tv}|${obj.kcal}`;
  if (otras || sugeridas?.clave !== clave) {
    if (!cfg.clave) return lugar('Falta la clave de OpenRouter (Ajustes)');
    if (!navigator.onLine) return lugar('Sin conexión');
    lugar('Pensando…');
    const frecuentes = L.recientes(items, new Date(), 10, 'comida', '', tv).map((i) => i.nombre);
    const evitar = otras && sugeridas ? sugeridas.lista.map((s) => s.nombre) : [];
    try {
      sugeridas = { clave, lista: L.leerSugerencias(await pedirIA(L.cuerpoSugerencias({ tiempo: tv, obj, frecuentes, evitar }))) };
    } catch (e) {
      return lugar(e.nota || 'No se pudo: ' + motivo(e));
    }
  }
  ul.innerHTML = sugeridas.lista.map((s, i) => `<li data-sug="${i}"><span class="txt"><b>${esc(s.nombre)}</b>` +
    `<small>P${s.p} C${s.c} G${s.g} · ${esc(s.alimentos.map((a) => `${a.nombre} ${a.gramos} g`).join(', '))}</small></span>` +
    `<span class="num">${L.miles(s.kcal)}</span><span class="mas-fila">${MAS}</span></li>`).join('');
}
// ---------- nutricionista: pregunta libre, responde con los datos de hoy ----------
async function preguntar(texto, el) {
  if (!texto || !el) return;
  el.hidden = false;
  if (!cfg.clave) { el.textContent = 'Falta la clave de OpenRouter (Ajustes)'; return; }
  if (!navigator.onLine) { el.textContent = 'Sin conexión'; return; }
  el.textContent = 'Pensando…';
  const hoy = L.diaClave(new Date());
  const delDia = items.filter((i) => i.estado === 'ok' && L.diaClave(new Date(i.t)) === hoy);
  const dias = L.porDia(items, new Date(), 7).filter((x) => x.n);
  const ctx = L.contexto({ m: metasActuales(), comidas: delDia.filter((i) => i.tipo === 'comida'),
    quemadas: L.sumar(delDia.filter((i) => i.tipo === 'ejercicio'), 'kcal'),
    promedio: dias.length ? Math.round(L.sumar(dias, 'kcal') / dias.length) : 0, kg: pesoActual(), pesoMeta: cfg.perfil?.pesoMeta || 0 });
  try {
    el.textContent = L.leerRespuesta(await pedirIA(L.cuerpoPregunta({ pregunta: texto, contexto: ctx })));
  } catch (e) {
    el.textContent = e.nota || 'No se pudo: ' + motivo(e);
  }
}

// ---------- plan del día (como Fitia): una opción por cada comida que falta hoy; tocarla = anotarla ----------
const planesDeHoy = () => items.filter((i) => i.tipo === 'plan' && L.diaClave(new Date(i.t)) === L.diaClave(new Date()));
async function planificarDia(dlg, lugar) {
  const m = metasActuales();
  const hoy = L.diaClave(new Date());
  const delDia = items.filter((i) => i.estado === 'ok' && L.diaClave(new Date(i.t)) === hoy);
  const comidas = delDia.filter((i) => i.tipo === 'comida');
  const ahora = L.momento(new Date());
  // las que faltan: desde la de ahora (de madrugada, el día entero), sin nada anotado; el snack no se planifica
  const desde = ahora === 'Snack' ? 0 : L.TIEMPOS.indexOf(ahora);
  const tiempos = L.TIEMPOS.slice(0, 4).filter((t, n) => n >= desde && !comidas.some((i) => L.tiempoDe(i) === t));
  const objs = L.planObjetivos(m, { kcal: L.sumar(comidas, 'kcal'), p: L.sumar(comidas, 'p'), c: L.sumar(comidas, 'c'), g: L.sumar(comidas, 'g') },
    L.sumar(delDia.filter((i) => i.tipo === 'ejercicio'), 'kcal'), tiempos);
  if (!objs.length) return lugar('No quedan comidas por planificar hoy');
  if (!cfg.clave) return lugar('Falta la clave de OpenRouter (Ajustes)');
  if (!navigator.onLine) return lugar('Sin conexión');
  lugar('Armando el plan…');
  let lista;
  try {
    const frecuentes = L.recientes(items, new Date(), 12, 'comida').map((i) => i.nombre);
    lista = L.leerPlan(await pedirIA(L.cuerpoPlan({ objs, frecuentes })), objs.map((o) => o.tiempo));
    if (!lista.length) throw new Error('sin comidas');
  } catch (e) {
    return lugar(e.nota || 'No se pudo: ' + motivo(e));
  }
  for (const p of items.filter((i) => i.tipo === 'plan')) await borrar(p); // el plan anterior (y los de otros días) se reemplaza
  for (const p of lista) await guardar({ id: `plan-${hoy}-${p.tiempo}`, tipo: 'plan', t: new Date().toISOString(), ...p });
  dlg.close();
  render();
  aviso(`Plan listo: ${lista.length} ${lista.length === 1 ? 'comida' : 'comidas'} · ${L.miles(L.sumar(lista, 'kcal'))} kcal`, 4000);
}
async function quitarPlan(dlg) {
  const quitados = planesDeHoy();
  for (const p of quitados) await borrar(p);
  dlg.close();
  render();
  aviso('Plan quitado', 4000, ['Deshacer', async () => { for (const p of quitados) await guardar(p); render(); }]);
}
async function anotarPlan(id) {
  const p = items.find((i) => i.id === id);
  if (!p) return;
  const it = copiaDe(p, nuevaHora(), p.tiempo);
  await borrar(p);
  await guardar(it);
  render();
  aviso(`${it.nombre} · ${L.miles(it.kcal)} kcal`, 4000, ['Deshacer', async () => { await borrar(it); await guardar(p); render(); }]);
}

async function anotarSugerencia(s) {
  const t = nuevaHora();
  const it = { id: crypto.randomUUID(), tipo: 'comida', t, tiempo: tiempoNuevo(t), estado: 'ok', nota: '', nombre: s.nombre,
    alimentos: structuredClone(s.alimentos), porcion: 1 };
  Object.assign(it, L.totales(it));
  await guardar(it);
  render();
  aviso(`${it.nombre} · ${L.miles(it.kcal)} kcal`, 4000, ['Deshacer', async () => { await borrar(it); render(); }]);
}
$('#c-sugerir').addEventListener('click', () => { tiempoElegido = null; abrirSugerencias(); }); // ideas para la comida de la hora

// ---------- ejercicio: lo escrito lo estima la IA con el peso; un número = esas kcal; los anteriores se repiten sin IA ----------
function abrirEjercicio() {
  const dlg = $('#editar');
  const f = dlg.querySelector('form');
  const previos = L.recientes(items, new Date(), 6, 'ejercicio');
  f.innerHTML = cabezaHoja('Ejercicio', 'anotar', 'Anotar') +
    '<div class="bloque"><label>¿Qué hiciste?<input name="texto" placeholder="ej. trote 30 min" autocomplete="off" enterkeyhint="done"></label></div>' +
    (previos.length ? `<div class="grupo-t">Repetir</div><div class="recientes vertical bloque">${previos.map((i) =>
      `<button type="button" data-repe="${i.id}"><span>${esc(i.nombre)}</span><small>${L.miles(i.kcal)}</small></button>`).join('')}</div>` : '');
  f.onkeydown = (e) => {
    if (e.key !== 'Enter' || e.isComposing) return;
    e.preventDefault();
    dlg.close('anotar');
  };
  f.onclick = (e) => {
    const b = e.target.closest('[data-repe]');
    if (b) { dlg.close(''); repetirEjercicio(b.dataset.repe); }
  };
  dlg.onclose = async () => {
    const texto = f.texto.value.trim();
    const accion = dlg.returnValue;
    dlg.returnValue = '';
    if (accion !== 'anotar' || !texto) return;
    const n = L.kcalRapidas(texto);
    const base = { id: crypto.randomUUID(), tipo: 'ejercicio', t: nuevaHora() };
    await guardar(n ? { ...base, estado: 'ok', nota: '', nombre: 'Ejercicio', kcal: n, minutos: 0 }
      : { ...base, texto, estado: 'pendiente', nota: 'estimando' });
    render();
    procesarCola();
  };
  dlg.showModal();
}
async function repetirEjercicio(id) {
  const o = items.find((i) => i.id === id);
  if (!o) return;
  const it = { id: crypto.randomUUID(), tipo: 'ejercicio', t: nuevaHora(), estado: 'ok', nota: '', nombre: o.nombre, kcal: o.kcal, minutos: o.minutos || 0 };
  await guardar(it);
  render();
  aviso(`${it.nombre} · ${L.miles(it.kcal)} kcal`, 4000, ['Deshacer', async () => { await borrar(it); render(); }]);
}

// ---------- editar ----------
// encabezado de hoja: Cancelar (cierra sin hacer nada) · título · acción principal
const cabezaHoja = (titulo, valor = 'guardar', txt = 'Guardar') =>
  `<div class="cabeza-hoja"><button value="">Cancelar</button><h2>${titulo}</h2><button value="${valor}">${txt}</button></div>`;
function abrirEditar(id) {
  const it = items.find((i) => i.id === id);
  if (!it) return;
  const dlg = $('#editar');
  const f = dlg.querySelector('form');
  const cats = [...new Set([...cfg.categorias, it.cat].filter(Boolean))];
  const listo = it.tipo === 'comida' && it.estado === 'ok';
  // borrador de porciones: se aplica solo al tocar Guardar
  const b = { alimentos: structuredClone(L.alimentosDe(it)), porcion: it.porcion || 1 };
  let manual = false; // escribió kcal/P/C/G a mano: esos números mandan
  const dt = new Date(it.t);
  const horaVista = `${L.diaClave(dt)}T${L.hora(dt)}`;
  const campoHora = `<label>Fecha y hora<input type="datetime-local" name="t" value="${horaVista}"></label>`;
  const tVisto = it.tipo === 'comida' && L.tiempoDe(it);
  const esFav = () => (cfg.favoritos || []).includes(L.normal(it.nombre));
  // como hoja: Cancelar y Guardar arriba, cada tema en su bloque, Borrar aparte al final (lejos de Guardar)
  const corregir = (ej) => `<div class="grupo-t">${it.estado === 'ok' ? 'Corregir con IA' : 'Volver a estimar'}</div>
       <div class="bloque"><div class="fila-boton"><input name="correccion" placeholder="ej. ${ej}" autocomplete="off" aria-label="Corrección">
         <button value="corregir">${it.estado === 'ok' ? 'Corregir' : 'Reintentar'}</button></div></div>`;
  f.innerHTML = cabezaHoja({ comida: 'Comida', ejercicio: 'Ejercicio', gasto: 'Gasto' }[it.tipo]) + (it.tipo === 'comida'
    ? `<div class="bloque"><div class="con-estrella">${it.mini ? `<img class="foto-ed" src="${esc(it.mini)}" alt="" onerror="this.remove()">` : ''}<label>Nombre<input name="nombre" value="${esc(it.nombre || it.texto || '')}"></label>
         ${listo ? `<button type="button" class="estrella" data-fav aria-pressed="${esFav()}" aria-label="Favorito">${esFav() ? '★' : '☆'}</button>` : ''}</div></div>
       ${listo ? `<div class="grupo-t">Porción</div><div class="bloque"><div class="mini porciones">${[0.25, 1 / 3, 0.5, 0.75, 1, 1.5, 2]
         .map((x) => `<button type="button" data-porc="${x}">${L.fraccion(x)}</button>`).join('')}</div>
       <label class="dividir">Dividir la olla entre<input name="div" inputmode="numeric" autocomplete="off" placeholder="—" value="${
         it.porcion < 0.5 && Math.abs(1 / it.porcion - Math.round(1 / it.porcion)) < 0.01 ? Math.round(1 / it.porcion) : ''}">personas</label>
       <ul class="alimentos"></ul></div>` : ''}
       <div class="grupo-t">Nutrición</div>
       <div class="bloque"><div class="grid4">
         <label>kcal<input name="kcal" inputmode="numeric" value="${it.kcal ?? ''}"></label>
         <label>P<input name="p" inputmode="numeric" value="${it.p ?? ''}"></label>
         <label>C<input name="c" inputmode="numeric" value="${it.c ?? ''}"></label>
         <label>G<input name="g" inputmode="numeric" value="${it.g ?? ''}"></label>
       </div>
       <div class="pie" id="micros-ed"></div></div>
       <div class="grupo-t">Cuándo</div>
       <div class="bloque"><label>Comida del día<select name="tiempo">${L.TIEMPOS.map((x) => `<option${x === tVisto ? ' selected' : ''}>${x}</option>`).join('')}</select></label>
         ${campoHora}</div>
       ${corregir('era otra cosa')}`
    : it.tipo === 'ejercicio'
    ? `<div class="bloque"><label>Ejercicio<input name="nombre" value="${esc(it.nombre || it.texto || '')}"></label>
       <div class="par"><label>kcal quemadas<input name="kcal" inputmode="numeric" value="${it.kcal ?? ''}"></label>
         <label>Minutos<input name="minutos" inputmode="numeric" value="${it.minutos || ''}"></label></div>
       ${campoHora}</div>
       ${corregir('fueron 45 min')}`
    : `<div class="bloque"><label>Monto<input name="monto" inputmode="numeric" value="${L.miles(it.monto)}"></label>
       <label>Categoría<select name="cat">${cats.map((c) => `<option${c === it.cat ? ' selected' : ''}>${esc(c)}</option>`).join('')}</select></label>
       <label>Detalle<input name="detalle" value="${esc(it.detalle || '')}" autocomplete="off"></label>
       ${campoHora}</div>`) +
    '<button value="borrar" class="borrar-fila">Borrar</button>';
  // Intro del teclado = Guardar (Corregir si se escribió una corrección); si no, el envío implícito toca el primer botón: Borrar
  f.onkeydown = (e) => {
    if (e.key !== 'Enter' || e.isComposing || e.target.tagName !== 'INPUT') return;
    e.preventDefault();
    dlg.close(e.target.name === 'correccion' && e.target.value.trim() ? 'corregir' : 'guardar');
  };
  dlg.onclose = async () => {
    const v = Object.fromEntries(new FormData(f));
    const accion = dlg.returnValue;
    dlg.returnValue = '';
    // el importador de Finanzas solo agrega líneas: un gasto ya exportado que se cambia o borra hay que arreglarlo allá
    const enExcel = it.tipo === 'gasto' && exportados().includes(it.id);
    const lineaAntes = it.tipo === 'gasto' && L.lineaExcel(it);
    // solo si se cambió: el campo no tiene segundos, y reescribir la hora cambiaba la línea del Excel (el importador la duplicaba)
    if (accion === 'guardar' && v.t && v.t !== horaVista && !isNaN(new Date(v.t))) it.t = new Date(v.t).toISOString(); // datetime-local = hora local
    if (accion === 'guardar' && v.tiempo && v.tiempo !== tVisto) it.tiempo = v.tiempo;
    if (accion === 'borrar') {
      await borrar(it);
      aviso(enExcel ? 'Borrado aquí; en el Excel sigue' : 'Borrado', 5000, ['Deshacer', async () => { await guardar(it); render(); }]);
    } else if (accion === 'guardar' && it.tipo === 'gasto') {
      it.monto = L.leerMonto(v.monto) || it.monto;
      it.cat = v.cat;
      it.detalle = v.detalle.trim();
      await guardar(it);
      if (enExcel && L.lineaExcel(it) !== lineaAntes) aviso('En el Excel, borra la fila anterior', 6000);
    } else if (accion === 'guardar' && it.tipo === 'ejercicio') {
      it.nombre = v.nombre.trim() || it.nombre || it.texto;
      it.minutos = L.leerMonto(v.minutos);
      if (L.leerMonto(v.kcal)) Object.assign(it, { kcal: L.leerMonto(v.kcal), estado: 'ok', nota: '' }); // escrito a mano: listo
      await guardar(it);
    } else if (accion === 'guardar') {
      it.nombre = v.nombre.trim() || it.nombre;
      if (manual && v.kcal !== '') {
        const n = L.leerMonto;
        Object.assign(it, { alimentos: [{ nombre: it.nombre, gramos: 0, kcal: n(v.kcal), p: n(v.p), c: n(v.c), g: n(v.g), q: 1 }], porcion: 1 });
      } else if (listo) Object.assign(it, b);
      if (it.alimentos) {
        Object.assign(it, L.totales(it), { estado: 'ok', nota: '' });
        delete it.foto;
        delete it.detalle;
      }
      await guardar(it);
    } else if (accion === 'corregir') {
      const c = v.correccion.trim();
      if (!c && it.estado === 'ok') return;
      if (c) it.correccion = c;
      Object.assign(it, { estado: 'pendiente', nota: 'estimando' });
      await guardar(it);
      procesarCola();
    }
    render();
  };
  if (it.tipo === 'comida') {
    const campo = (k) => f.elements.namedItem(k);
    const lista = f.querySelector('.alimentos');
    // filas armadas una vez: pintar() solo cambia cifras, así el campo de gramos no pierde el foco mientras se escribe
    if (lista) lista.innerHTML = b.alimentos.map((a, i) => `<li><span class="txt"><b>${esc(a.nombre)}</b><small></small></span>` +
      (a.gramos ? `<label class="gramos"><input data-gr="${i}" inputmode="decimal" enterkeyhint="done" autocomplete="off" aria-label="Gramos de ${esc(a.nombre)}">g</label>` : '') +
      (b.alimentos.length > 1 ? `<span class="paso"><button type="button" data-al="${i}" data-d="-1" aria-label="Menos ${esc(a.nombre)}">−</button>` +
        `<b></b><button type="button" data-al="${i}" data-d="1" aria-label="Más ${esc(a.nombre)}">+</button></span>` : '') +
      '</li>').join('');
    const pintar = (escribiendo) => {
      const t = L.totales(b);
      if (!manual) for (const k of ['kcal', 'p', 'c', 'g']) campo(k).value = t[k];
      $('#micros-ed').textContent = b.alimentos.some((a) => 'fib' in a) ? `Fibra ${t.fib} g · Azúcar ${t.azu} g · Sodio ${L.miles(t.sod)} mg` : '';
      f.querySelectorAll('[data-porc]').forEach((x) => x.classList.toggle('sel', Number(x.dataset.porc) === b.porcion));
      b.alimentos.forEach((a, i) => {
        const li = lista.children[i];
        const k = b.porcion * a.q;
        li.querySelector('small').textContent = `${Math.round(a.kcal * k)} kcal`;
        const gr = li.querySelector('[data-gr]');
        if (gr && gr !== escribiendo) gr.value = Math.round(a.gramos * k);
        const q = li.querySelector('.paso b');
        if (q) q.textContent = L.fraccion(a.q);
      });
    };
    // gramos escritos → cantidad de ese alimento, con las cifras que ya estimó la IA (sin volver a preguntarle)
    if (lista) lista.oninput = (e) => {
      const a = b.alimentos[e.target.dataset.gr];
      if (!a) return;
      a.q = Math.max(0, parseFloat(e.target.value.replace(',', '.')) || 0) / (a.gramos * b.porcion);
      manual = false;
      pintar(e.target);
    };
    f.onclick = (e) => {
      const estrella = e.target.closest('[data-fav]');
      if (estrella) { // favorito al tiro (por nombre: vale para todas las veces que se anotó)
        const k = L.normal(it.nombre);
        const favs = new Set(cfg.favoritos || []);
        if (favs.has(k)) favs.delete(k); else favs.add(k);
        cfg.favoritos = [...favs];
        guardarCfg();
        estrella.textContent = esFav() ? '★' : '☆';
        estrella.setAttribute('aria-pressed', esFav());
        return;
      }
      const x = e.target.closest('[data-porc], [data-al]');
      if (!x) return;
      if (x.dataset.porc) { b.porcion = Number(x.dataset.porc); campo('div').value = ''; }
      else { const a = b.alimentos[x.dataset.al]; a.q = L.paso(a.q, Number(x.dataset.d)); }
      manual = false;
      pintar();
    };
    f.querySelector('.grid4').oninput = () => { manual = true; };
    // olla para varios: la porción es 1/N de lo estimado (sin volver a preguntar a la IA)
    if (listo) campo('div').oninput = (e) => {
      const n = L.leerMonto(e.target.value);
      if (n < 2 || n > 50) return;
      b.porcion = 1 / n;
      manual = false;
      pintar();
    };
    if (listo) pintar();
  } else f.onclick = null;
  dlg.showModal();
}

// ---------- ajustes, respaldo y Excel ----------
const numero = (s) => parseFloat(String(s).replace(',', '.')) || 0;
// perfil escrito en Ajustes (aún sin guardar), para mostrar la meta mientras se llena
function perfilDe(f) {
  return { sexo: f.sexo.value, edad: numero(f.edad.value), altura: numero(f.altura.value), actividad: Number(f.actividad.value), ritmo: Number(f.ritmo.value),
    pesoMeta: Math.round(numero(f.pesoMeta.value) * 10) / 10, dieta: f.dieta.value };
}
function pintarMeta() {
  const f = $('#ajustes form');
  const auto = L.metas(perfilDe(f), numero(f.peso.value));
  const m = L.metas(perfilDe(f), numero(f.peso.value), L.leerMonto(f.meta.value));
  f.meta.placeholder = auto ? `automática: ${L.miles(auto.kcal)}` : 'automática';
  $('#meta-calc').innerHTML = m // solo números calculados: sin texto de la persona
    ? `${L.miles(m.kcal)} kcal · P ${m.p} · C ${m.c} · G ${m.g} g` + (m.tdee ? `<small>gastas ~${L.miles(m.tdee)} kcal/día</small>` : '')
    : 'Completa sexo, edad, altura y peso';
}
$('#ajustes form').addEventListener('input', pintarMeta);
$('#ajustes [name=actividad]').innerHTML = L.ACTIVIDAD.map(([v, t]) => `<option value="${v}">${t}</option>`).join('');
$('#ajustes [name=ritmo]').innerHTML = L.RITMOS.map(([v, t]) => `<option value="${v}">${t}</option>`).join('');
$('#ajustes [name=dieta]').innerHTML = L.DIETAS.map(([v, t]) => `<option value="${v}">${t}</option>`).join('');
$('#c-objetivo').addEventListener('click', () => $('#abrir-ajustes').click());

// categorías de gasto como fichas (× quita, «Agregar» o Intro suma); el orden es el de los botones en Gasto
const catsAj = () => $('#ajustes form').categorias.value.split(',').map((s) => s.trim()).filter(Boolean);
function pintarCats(lista = catsAj()) {
  $('#ajustes form').categorias.value = lista.join(', ');
  $('#aj-cats').innerHTML = lista.map((c, i) =>
    `<button type="button" data-quitar-cat="${i}" aria-label="Quitar ${esc(c)}">${esc(c)}<span aria-hidden="true">×</span></button>`).join('');
}
function agregarCat() {
  const c = $('#aj-cat').value.replace(/,/g, ' ').trim(); // la coma separa categorías
  if (!c) return;
  const lista = catsAj();
  if (!lista.some((x) => L.normal(x) === L.normal(c))) lista.push(c[0].toUpperCase() + c.slice(1));
  $('#aj-cat').value = '';
  pintarCats(lista);
}
$('#aj-cat-mas').addEventListener('click', agregarCat);
$('#aj-cat').addEventListener('keydown', (e) => { // Intro agrega (si no, cerraría Ajustes)
  if (e.key !== 'Enter' || e.isComposing) return;
  e.preventDefault();
  agregarCat();
});

$('#abrir-ajustes').addEventListener('click', () => {
  const f = $('#ajustes form');
  const pf = cfg.perfil || {};
  f.sexo.value = pf.sexo || '';
  f.edad.value = pf.edad || '';
  f.altura.value = pf.altura || '';
  f.peso.value = pesoActual() ? String(pesoActual()).replace('.', ',') : '';
  f.actividad.value = String(pf.actividad || 1.375);
  f.ritmo.value = String(pf.ritmo || 0);
  f.pesoMeta.value = pf.pesoMeta ? String(pf.pesoMeta).replace('.', ',') : '';
  f.dieta.value = pf.dieta || 'equilibrada';
  f.presupuesto.value = L.miles(cfg.presupuesto);
  f.meta.value = cfg.meta ? L.miles(cfg.meta) : '';
  pintarMeta();
  pintarCombos();
  f.categorias.value = cfg.categorias.join(', ');
  pintarCats();
  f.clave.value = cfg.clave;
  pintarGuardado();
  $('#saldo').textContent = '';
  if (cfg.clave && navigator.onLine) // saldo de OpenRouter, para que «sin saldo» no pille por sorpresa
    fetch('https://openrouter.ai/api/v1/credits', { headers: { Authorization: `Bearer ${cfg.clave}` }, signal: AbortSignal.timeout(8000) })
      .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
      .then(({ data }) => { $('#saldo').textContent = `Saldo OpenRouter: US$ ${(data.total_credits - data.total_usage).toFixed(2).replace('.', ',')}`; })
      .catch(() => {});
  $('#ajustes').showModal();
});
$('#ajustes').addEventListener('close', () => {
  const f = $('#ajustes form');
  agregarCat(); // escrita y sin tocar «Agregar»: también cuenta
  const cats = f.categorias.value.split(',').map((s) => s.trim()).filter(Boolean);
  const pegada = f.clave.value.trim();
  const clave = (pegada.match(/sk-or-[\w-]+/) || [pegada])[0]; // por si se pegó con texto alrededor
  if (clave !== cfg.clave) // clave nueva: reintentar solas las que fallaron por clave
    for (const it of items.filter((i) => i.estado === 'error' && i.nota === 'clave inválida')) { it.estado = 'pendiente'; guardar(it); }
  // peso distinto al último = un registro nuevo de hoy (así queda en el gráfico de Progreso)
  const kg = Math.round(numero(f.peso.value) * 10) / 10;
  if (kg >= 20 && kg <= 400 && kg !== pesoActual()) anotarPeso(kg);
  cfg = { ...cfg, presupuesto: L.leerMonto(f.presupuesto.value), meta: L.leerMonto(f.meta.value), categorias: cats.length ? cats : CFG_DEF.categorias, clave, perfil: perfilDe(f) };
  guardarCfg();
  render();
  procesarCola();
});

// true = la persona completó la hoja de compartir (o se descargó, fuera del iPhone)
async function compartir(archivos) {
  if (navigator.canShare?.({ files: archivos })) {
    try { await navigator.share({ files: archivos }); return true; }
    catch (e) { if (e.name !== 'AbortError') aviso('No se pudo compartir: ' + motivo(e), 8000); return false; }
  }
  for (const f of archivos) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(f);
    a.download = f.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  return true;
}

// Un solo botón: gastos para el Excel + respaldo de todo, juntos (Save to Files → iCloud Drive/Finanzas).
// Siempre completos: el importador de Finanzas descarta líneas ya importadas; el respaldo reemplaza al anterior.
// .txt también el respaldo: la hoja de compartir acepta texto en todos lados, JSON no siempre.
$('#guardar-icloud').addEventListener('click', async () => {
  const gastos = items.filter((i) => i.tipo === 'gasto').sort((a, b) => (a.t < b.t ? -1 : 1));
  const sinFotos = items.map(({ foto, mini, ...resto }) => resto); // fotos fuera: el respaldo es texto y pesaría MB
  const ok = await compartir([
    new File([gastos.map(L.lineaExcel).join('\n') + '\n'], 'gastos_app.txt', { type: 'text/plain' }),
    new File([JSON.stringify(sinFotos)], 'registro-respaldo.txt', { type: 'text/plain' }),
  ]);
  if (!ok) return;
  localStorage.setItem('guardado', new Date().toISOString());
  try { localStorage.setItem('exportados', JSON.stringify(gastos.map((g) => g.id))); } catch {}
  localStorage.setItem('cambios', '0');
  pintarGuardado();
});

// ids de los gastos que ya fueron al Excel (en el último «Guardar en iCloud»)
function exportados() {
  try { return JSON.parse(localStorage.getItem('exportados') || '[]'); } catch { return []; }
}

// Punto en Ajustes: hay cambios sin guardar y lo último guardado (o el dato más viejo) tiene más de 3 días.
function pintarGuardado() {
  const ult = localStorage.getItem('guardado');
  const cambios = Number(localStorage.getItem('cambios')) || 0;
  const desde = ult || items.reduce((m, i) => (i.t < m ? i.t : m), new Date().toISOString());
  $('#abrir-ajustes').classList.toggle('punto', cambios > 0 && Date.now() - new Date(desde) > 3 * 864e5);
  const dias = ult ? Math.floor((Date.now() - new Date(ult)) / 864e5) : -1;
  $('#version').textContent = `v${VERSION} · ${items.length} registros · ` +
    (dias < 0 ? 'nunca guardado' : dias === 0 ? 'guardado hoy' : dias === 1 ? 'guardado ayer' : `guardado hace ${dias} días`);
}
$('#restaurar').addEventListener('change', async (e) => {
  const archivo = e.target.files[0];
  e.target.value = '';
  if (!archivo) return;
  let lista;
  try { lista = JSON.parse(await archivo.text()); } catch { aviso('Archivo inválido'); return; }
  if (!Array.isArray(lista)) { aviso('Archivo inválido'); return; }
  const ids = new Set(items.map((i) => i.id));
  let n = 0;
  for (const it of lista) {
    if (!it || typeof it.id !== 'string' || !['comida', 'gasto', 'peso', 'agua', 'ejercicio', 'plan', 'combo'].includes(it.tipo) || isNaN(new Date(it.t))) continue;
    if (ids.has(it.id)) continue; // lo que ya está en el teléfono manda
    if (it.tipo === 'comida' && it.estado !== 'ok') it.estado = 'error'; // sin foto no se puede estimar sola
    await guardar(it);
    n++;
  }
  render();
  aviso(`${n} restaurados`);
});

// ---------- recordatorios (push enviado por GitHub Actions a las 13:45 y 20:45) ----------
const VAPID = 'BE-d3Q5RdRNtI9LWObjRyObO2f_TXkd3g-SfoQbv3JC9VoE25Ga_DmniNE6l4_Gb_aKOy3QyxN0HlOkuKmiNrak'; // pública
const aBytes = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4)), (c) => c.charCodeAt(0));
$('#recordatorios').addEventListener('click', async () => {
  try {
    if (!('PushManager' in window) || !('Notification' in window)) throw new Error('ábrela desde el ícono de inicio');
    if ((await Notification.requestPermission()) !== 'granted') throw new Error('sin permiso para notificaciones');
    const reg = await navigator.serviceWorker.ready;
    const sub = (await reg.pushManager.getSubscription())
      || (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: aBytes(VAPID) }));
    const codigo = JSON.stringify(sub); // se guarda como secreto PUSH_SUB en GitHub (una vez por teléfono)
    const ta = $('#push-sub');
    ta.value = codigo;
    ta.hidden = false;
    ta.select();
    try { await navigator.clipboard.writeText(codigo); aviso('Código copiado', 4000); } catch { aviso('Copia el código de abajo', 4000); }
  } catch (e) {
    aviso('Recordatorios: ' + motivo(e), 8000);
  }
});

// ---------- inicio ----------
espejoAjustes();
addEventListener('online', procesarCola);
let ocultaDesde = 0;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { ocultaDesde = Date.now(); return; }
  if (Date.now() - ocultaDesde > 5 * 60e3) { diaOff = 0; semOff = 0; tiempoElegido = null; } // al volver (quizá otro día), no seguir anotando en el día ni la comida que se miraba
  render();
  procesarCola();
  navigator.serviceWorker?.getRegistration().then((r) => r?.update()).catch(() => {}); // al volver a la app, buscar versión nueva
});
setInterval(() => { if (items.some((i) => i.estado === 'pendiente')) procesarCola(); }, 20000);
navigator.storage?.persist?.();
if ('serviceWorker' in navigator) {
  const habia = !!navigator.serviceWorker.controller; // la primera instalación no es «versión nueva»
  navigator.serviceWorker.register('sw.js');
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (habia) aviso('Versión nueva lista', 30000, ['Actualizar', () => location.reload()]);
  });
}
// Abierta en Safari y no desde el ícono: Safari guarda los datos aparte, así que avisar.
$('#en-safari').hidden = !(/iPhone|iPad|iPod/.test(navigator.userAgent) && !navigator.standalone && !matchMedia('(display-mode: standalone)').matches);

try { items = await tx('readonly', (s) => s.getAll()); } catch (e) { aviso('No se pudieron leer los datos: ' + motivo(e), 8000); }
for (const it of items.filter((i) => i.estado === 'preparando')) { // la app se cerró a mitad de una foto
  Object.assign(it, { estado: 'error', nota: 'la foto no alcanzó a guardarse' });
  guardar(it);
}
espejoAjustes(); // ya con el peso: la meta del recordatorio
render();
procesarCola();
// novedades una vez, al pasar desde antes de la v35 con datos (quien recién empieza no tiene nada «nuevo» que ver)
try {
  const visto = localStorage.getItem('novedades');
  if (visto !== VERSION) {
    if (items.length && Number(visto || 0) < 35) {
      $('#nov-objetivo').hidden = !!metasActuales();
      $('#novedades').onclose = () => { if ($('#novedades').returnValue === 'objetivo') $('#abrir-ajustes').click(); };
      $('#novedades').showModal();
    }
    localStorage.setItem('novedades', VERSION);
  }
} catch {}
