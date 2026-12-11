// Funciones puras (sin DOM) para poder probarlas con node: node test.mjs
export const MODELOS = ['google/gemini-3.6-flash', 'google/gemini-3.5-flash-lite'];
export const URL_API = 'https://openrouter.ai/api/v1/chat/completions';

// Mismo prompt y esquema que el Atajo «Comida» (crear_atajo.py), ya probados.
export const PROMPT =
  'Registro de calorías (Chile). Recibes la foto de un plato, de un envase o de su tabla nutricional, ' +
  'los datos de un producto escaneado, o un texto. Con tabla nutricional o datos del producto, usa esos ' +
  'valores para la cantidad indicada (sin cantidad: 1 porción). Con un plato, reconoce cada alimento y ' +
  'estima la porción que se ve. nombre: el plato completo, máximo 4 palabras en español. ' +
  'alimentos: cada alimento por separado (un producto envasado o un plato indivisible = 1 alimento), ' +
  'con su nombre corto, gramos (o ml) estimados, y kcal y gramos de proteína, carbohidratos y grasa ' +
  'para esa cantidad, además de gramos de fibra y de azúcar y miligramos de sodio. Cifras enteras. codigo: si se ve un código de barras, sus dígitos tal como están ' +
  'impresos bajo las barras; si no se ve o no se leen todos, texto vacío.';

const ALIMENTO = {
  type: 'object',
  properties: {
    nombre: { type: 'string' },
    gramos: { type: 'integer' },
    kcal: { type: 'integer' },
    proteina: { type: 'integer' },
    carbohidratos: { type: 'integer' },
    grasa: { type: 'integer' },
    fibra: { type: 'integer' },
    azucar: { type: 'integer' },
    sodio: { type: 'integer' }, // mg
  },
  required: ['nombre', 'gramos', 'kcal', 'proteina', 'carbohidratos', 'grasa', 'fibra', 'azucar', 'sodio'],
};
const ESQUEMA = {
  type: 'object',
  properties: { nombre: { type: 'string' }, codigo: { type: 'string' }, alimentos: { type: 'array', items: ALIMENTO } },
  required: ['nombre', 'codigo', 'alimentos'],
};

export function cuerpoEstimacion({ texto, imagen, anterior, correccion }) {
  const partes = [{ type: 'text', text: PROMPT }];
  if (imagen) partes.push({ type: 'image_url', image_url: { url: imagen } });
  if (texto) partes.push({ type: 'text', text: texto });
  if (correccion)
    partes.push({
      type: 'text',
      text: `Tu estimación anterior: ${anterior || '(ninguna)'}. Corrección de la persona: ${correccion}. Entrega la estimación corregida.`,
    });
  return {
    models: MODELOS,
    messages: [{ role: 'user', content: partes }],
    response_format: { type: 'json_schema', json_schema: { name: 'comida', strict: true, schema: ESQUEMA } },
    reasoning: { effort: 'low' },
    // OpenRouter reserva saldo por el máximo de salida: sin tope, con poco saldo rechaza (402 in_flight). Una foto usa ~300.
    max_tokens: 4096,
  };
}

// Ejercicio: kcal gastadas solo por la actividad (sin el basal), con el peso de la persona.
const ESQUEMA_EJERCICIO = {
  type: 'object',
  properties: { nombre: { type: 'string' }, minutos: { type: 'integer' }, kcal: { type: 'integer' } },
  required: ['nombre', 'minutos', 'kcal'],
};
export function cuerpoEjercicio({ texto, kg, anterior, correccion }) {
  const partes = [{ type: 'text', text:
    `Registro de actividad física (Chile). Estima las kcal que gastó una persona de ${kg > 0 ? kg : 70} kg en lo descrito, ` +
    'solo por la actividad (sin el metabolismo basal), con valores MET típicos. nombre: la actividad, máximo 4 palabras ' +
    'en español; minutos: la duración (si no la dice, la típica); kcal: entero.' }, { type: 'text', text: texto || '' }];
  if (correccion) partes.push({ type: 'text', text: `Tu estimación anterior: ${anterior || '(ninguna)'}. Corrección de la persona: ${correccion}. Entrega la estimación corregida.` });
  return {
    models: MODELOS,
    messages: [{ role: 'user', content: partes }],
    response_format: { type: 'json_schema', json_schema: { name: 'ejercicio', strict: true, schema: ESQUEMA_EJERCICIO } },
    reasoning: { effort: 'low' },
    max_tokens: 4096,
  };
}
export function leerEjercicio(respuesta) {
  const j = jsonDe(respuesta);
  const n = (x) => Math.max(0, Math.round(Number(x) || 0));
  if (!(n(j.kcal) > 0)) throw new Error('sin kcal');
  return { nombre: String(j.nombre || 'Ejercicio').slice(0, 40), minutos: n(j.minutos), kcal: n(j.kcal) };
}

const jsonDe = (respuesta) => JSON.parse(String(respuesta.choices[0].message.content).replace(/^\s*```(json)?|```\s*$/g, ''));
// Un plato que entrega la IA (estimación o sugerencia) → { nombre, alimentos, porcion, kcal, p, c, g }.
function plato(j) {
  const n = (x) => Math.max(0, Math.round(Number(x) || 0));
  const alimentos = (Array.isArray(j.alimentos) ? j.alimentos : []).map((a) => ({
    nombre: String(a.nombre || '').slice(0, 40),
    gramos: n(a.gramos),
    kcal: n(a.kcal),
    p: n(a.proteina),
    c: n(a.carbohidratos),
    g: n(a.grasa),
    fib: n(a.fibra),
    azu: n(a.azucar),
    sod: n(a.sodio),
    q: 1,
  }));
  if (!alimentos.length) throw new Error('sin alimentos');
  const est = { nombre: String(j.nombre || alimentos[0].nombre || 'Comida').slice(0, 60), alimentos, porcion: 1 };
  return { ...est, ...totales(est) };
}

export function leerEstimacion(respuesta) {
  const j = jsonDe(respuesta);
  const est = plato(j);
  const codigo = String(j.codigo || '').replace(/\D/g, '');
  if (eanValido(codigo)) est.codigo = codigo;
  return est;
}

// «¿Qué como?»: cuánto le toca a esta comida de lo que queda del día (reparto típico; la cena puede usar todo lo que queda).
export const REPARTO = { Desayuno: 0.25, Almuerzo: 0.35, Once: 0.15, Cena: 0.25, Snack: 0.1 };
export function objetivoComida(m, comido, tiempo, quemadas = 0) {
  const queda = { kcal: m.kcal + quemadas - comido.kcal, p: m.p - comido.p, c: m.c - comido.c, g: m.g - comido.g };
  const tope = tiempo === 'Cena' ? queda.kcal : m.kcal * REPARTO[tiempo] * 1.2;
  const kcal = Math.round(Math.min(queda.kcal, tope) / 10) * 10;
  if (kcal < 80) return null; // ya no queda: nada que sugerir
  const f = kcal / queda.kcal;
  return { kcal, p: Math.max(0, Math.round(queda.p * f)), c: Math.max(0, Math.round(queda.c * f)), g: Math.max(0, Math.round(queda.g * f)) };
}
export function cuerpoSugerencias({ tiempo, obj, frecuentes = [], evitar = [] }) {
  const texto = `Sugiere 3 opciones distintas de ${tiempo.toLowerCase()} para una persona en Chile. Cada opción debe sumar ` +
    `cerca de ${obj.kcal} kcal sin pasarse, con alrededor de ${obj.p} g de proteína, ${obj.c} g de carbohidratos y ${obj.g} g de grasa. ` +
    'Comidas simples y comunes en Chile, fáciles de preparar o comprar. ' +
    (frecuentes.length ? `Usa de preferencia cosas que suele comer: ${frecuentes.join(', ')}. ` : '') +
    (evitar.length ? `No repitas: ${evitar.join(', ')}. ` : '') +
    'nombre: el plato, máximo 4 palabras en español. alimentos: cada alimento con su nombre corto, gramos (o ml), ' +
    'y kcal y gramos de proteína, carbohidratos y grasa para esa cantidad, más gramos de fibra y azúcar y mg de sodio. Cifras enteras.';
  return {
    models: MODELOS,
    messages: [{ role: 'user', content: [{ type: 'text', text: texto }] }],
    response_format: { type: 'json_schema', json_schema: { name: 'sugerencias', strict: true, schema: {
      type: 'object',
      properties: { opciones: { type: 'array', items: { type: 'object', properties: { nombre: { type: 'string' }, alimentos: { type: 'array', items: ALIMENTO } }, required: ['nombre', 'alimentos'] } } },
      required: ['opciones'],
    } } },
    reasoning: { effort: 'low' },
    max_tokens: 4096,
  };
}
// Pregunta libre al «nutricionista»: respuesta corta con los datos del día (texto, sin esquema).
export function cuerpoPregunta({ pregunta, contexto }) {
  return {
    models: MODELOS,
    messages: [
      { role: 'system', content: 'Eres un nutricionista que acompaña el registro de comidas de una persona en Chile. ' +
        'Responde en español de Chile, cercano y concreto, en máximo 3 frases y sin listas, usando sus datos y cifras. ' +
        'Es consejo general: si pregunta algo médico (enfermedades, medicamentos, embarazo), dile que lo vea con un profesional.' },
      { role: 'user', content: `Mis datos: ${contexto}\n\nPregunta: ${pregunta}` },
    ],
    reasoning: { effort: 'low' },
    max_tokens: 2048,
  };
}
export function leerRespuesta(respuesta) {
  const t = String(respuesta.choices?.[0]?.message?.content || '').trim();
  if (!t) throw new Error('sin respuesta');
  return t.slice(0, 1200);
}
// Lo que el nutricionista necesita saber, en una línea.
export function contexto({ m, comidas, quemadas = 0, promedio = 0, kg = 0, pesoMeta = 0, ahora = new Date() }) {
  const s = (k) => sumar(comidas, k);
  return [
    m ? `meta ${m.kcal} kcal (P ${m.p} g, C ${m.c} g, G ${m.g} g)` : 'sin meta definida',
    `hoy comí ${s('kcal')} kcal (P ${s('p')} g, C ${s('c')} g, G ${s('g')} g)`,
    comidas.some((i) => i.fib != null) ? `fibra ${s('fib')} g, azúcar ${s('azu')} g, sodio ${s('sod')} mg` : '',
    quemadas ? `ejercicio ${quemadas} kcal` : '',
    m ? `me quedan ${m.kcal + quemadas - s('kcal')} kcal` : '',
    comidas.length ? `comidas de hoy: ${comidas.map((i) => `${i.nombre} ${i.kcal} kcal`).join(', ')}` : 'hoy no he anotado comidas',
    promedio ? `promedio últimos 7 días ${promedio} kcal` : '',
    kg ? `peso ${kg} kg${pesoMeta ? `, meta ${pesoMeta} kg` : ''}` : '',
    `son las ${hora(ahora)} (${momento(ahora).toLowerCase()})`,
  ].filter(Boolean).join('; ');
}

// Resumen semanal: los 7 días en una línea para el nutricionista.
export const PREGUNTA_SEMANA = 'Hazme un resumen de mi última semana: qué hice bien, qué puedo mejorar y un consejo concreto para los próximos días.';
export function contextoSemana({ dias, m, cambio, racha: r = 0, kg = 0, pesoMeta = 0 }) {
  const con = dias.filter((x) => x.n);
  const dia = (x) => `${diaCorto(x.dia)}: ${x.n ? `${x.kcal} kcal (P ${x.p}, C ${x.c}, G ${x.g})` : 'sin anotar'}${x.ej ? `, ejercicio ${x.ej} kcal` : ''}`;
  return [
    m ? `meta diaria ${m.kcal} kcal (P ${m.p} g, C ${m.c} g, G ${m.g} g)` : 'sin meta definida',
    `últimos 7 días: ${dias.map(dia).join('; ')}`,
    con.length ? `promedio de los días anotados ${Math.round(sumar(con, 'kcal') / con.length)} kcal` : '',
    `racha actual ${r} días`,
    kg ? `peso ${kg} kg${cambio ? ` (${cambio.kg > 0 ? '+' : ''}${cambio.kg} kg en ${cambio.dias} días)` : ''}${pesoMeta ? `, meta ${pesoMeta} kg` : ''}` : '',
  ].filter(Boolean).join('; ');
}

// Plan del día: lo que queda repartido entre las comidas que faltan (según REPARTO), una opción para cada una.
export function planObjetivos(m, comido, quemadas, tiempos) {
  const queda = { kcal: m.kcal + quemadas - comido.kcal, p: m.p - comido.p, c: m.c - comido.c, g: m.g - comido.g };
  const total = tiempos.reduce((s, t) => s + REPARTO[t], 0);
  return tiempos.map((t) => {
    const f = REPARTO[t] / total;
    const kcal = Math.round((queda.kcal * f) / 10) * 10;
    return kcal >= 80 && { tiempo: t, kcal, p: Math.max(0, Math.round(queda.p * f)), c: Math.max(0, Math.round(queda.c * f)), g: Math.max(0, Math.round(queda.g * f)) };
  }).filter(Boolean);
}
export function cuerpoPlan({ objs, frecuentes = [] }) {
  const texto = 'Arma un plan de comidas para hoy en Chile, una opción para cada comida: ' +
    objs.map((o) => `${o.tiempo} ~${o.kcal} kcal (P ${o.p} g, C ${o.c} g, G ${o.g} g)`).join('; ') + '. ' +
    'Cada una cerca de sus kcal sin pasarse, distintas entre sí, simples y comunes en Chile. ' +
    (frecuentes.length ? `Usa de preferencia cosas que suele comer: ${frecuentes.join(', ')}. ` : '') +
    'tiempo: el nombre de la comida tal cual. nombre: el plato, máximo 4 palabras en español. alimentos: cada alimento con su ' +
    'nombre corto, gramos (o ml), y kcal y gramos de proteína, carbohidratos y grasa para esa cantidad, más gramos de fibra y azúcar y mg de sodio. Cifras enteras.';
  return {
    models: MODELOS,
    messages: [{ role: 'user', content: [{ type: 'text', text: texto }] }],
    response_format: { type: 'json_schema', json_schema: { name: 'plan', strict: true, schema: {
      type: 'object',
      properties: { comidas: { type: 'array', items: { type: 'object', properties: {
        tiempo: { type: 'string', enum: objs.map((o) => o.tiempo) }, nombre: { type: 'string' }, alimentos: { type: 'array', items: ALIMENTO },
      }, required: ['tiempo', 'nombre', 'alimentos'] } } },
      required: ['comidas'],
    } } },
    reasoning: { effort: 'low' },
    max_tokens: 4096,
  };
}
// Una por comida pedida (la primera si repite); las que no sirven se descartan.
export function leerPlan(respuesta, tiempos) {
  const vistos = new Set();
  return (jsonDe(respuesta).comidas || []).flatMap((o) => {
    if (!tiempos.includes(o.tiempo) || vistos.has(o.tiempo)) return [];
    try { const p = plato(o); vistos.add(o.tiempo); return [{ tiempo: o.tiempo, ...p }]; } catch { return []; }
  });
}

export function leerSugerencias(respuesta) {
  const lista = (jsonDe(respuesta).opciones || []).flatMap((o) => { try { return [plato(o)]; } catch { return []; } });
  if (!lista.length) throw new Error('sin opciones');
  return lista.slice(0, 3);
}

// EAN-8, UPC-A (12) o EAN-13 con su dígito verificador: descarta dígitos mal leídos por la IA.
export function eanValido(s) {
  if (!/^(\d{8}|\d{12}|\d{13})$/.test(s)) return false;
  const d = [...s].map(Number).reverse(); // desde el verificador: pesos 1,3,1,3… hacia la izquierda
  return d.reduce((t, x, i) => t + x * (i % 2 ? 3 : 1), 0) % 10 === 0;
}

export const urlOFF = (codigo) =>
  `https://world.openfoodfacts.org/api/v2/product/${codigo}?fields=product_name,product_name_es,serving_quantity,product_quantity,nutriments`;

// Producto envasado con código: Open Food Facts manda (por 100 g × 1 porción de la etiqueta), no lo que adivinó la IA.
// null = no sirve (no está, sin kcal, o la IA vio más de un alimento) → queda la estimación de la IA.
export function conOFF(est, off) {
  const p = off && off.status === 1 && off.product;
  const n = p && p.nutriments;
  if (!n || est.alimentos.length !== 1 || !(parseFloat(n['energy-kcal_100g']) >= 0)) return null; // NaN si falta, '' o null
  // porción de la etiqueta; sin ella, el envase si es de una porción (lata, barra); un envase grande (arroz 1 kg) no se come entero
  const envase = Number(p.product_quantity) || 0;
  const gramos = Math.round(Number(p.serving_quantity) || (envase && envase <= 600 ? envase : est.alimentos[0].gramos || 100));
  const k = (x) => Math.max(0, Math.round(((Number(n[x]) || 0) * gramos) / 100));
  const nombre = String(p.product_name_es || p.product_name || '').trim().slice(0, 40) || est.alimentos[0].nombre;
  const alimentos = [{ nombre, gramos, kcal: k('energy-kcal_100g'), p: k('proteins_100g'), c: k('carbohydrates_100g'), g: k('fat_100g'),
    fib: k('fiber_100g'), azu: k('sugars_100g'), sod: Math.max(0, Math.round((Number(n.sodium_100g) || 0) * gramos * 10)), q: 1 }]; // sodio de OFF: g/100 g → mg
  const r = { ...est, nombre: nombre.slice(0, 60), alimentos, porcion: 1 };
  return { ...r, ...totales(r) };
}

// Código leído en el teléfono (escáner): solo Open Food Facts, sin IA. null = no está o no trae kcal.
export const deCodigo = (codigo, off) =>
  conOFF({ nombre: 'Producto', codigo, alimentos: [{ nombre: 'Producto', gramos: 100, kcal: 0, p: 0, c: 0, g: 0, q: 1 }], porcion: 1 }, off);

// Totales = Σ alimento × su cantidad, × porción del plato. Se guardan en el ítem para sumar sin recalcular.
export function totales({ alimentos, porcion = 1 }) {
  const t = (k) => Math.round(alimentos.reduce((s, a) => s + (Number(a[k]) || 0) * a.q, 0) * porcion); // sin el dato (registros viejos) = 0
  return { kcal: t('kcal'), p: t('p'), c: t('c'), g: t('g'), fib: t('fib'), azu: t('azu'), sod: t('sod') };
}

// Comidas guardadas antes de separar alimentos: un solo alimento con sus totales.
export const alimentosDe = (it) =>
  it.alimentos || [{ nombre: it.nombre || it.texto || 'Comida', gramos: 0, kcal: it.kcal || 0, p: it.p || 0, c: it.c || 0, g: it.g || 0, q: 1 }];

export const PASOS = [0, 0.25, 0.5, 0.75, 1, 1.5, 2, 2.5, 3, 4];
export function paso(q, dir) {
  const i = dir > 0 ? PASOS.findIndex((x) => x > q) : PASOS.findLastIndex((x) => x < q);
  return i < 0 ? q : PASOS[i];
}
export function fraccion(x) {
  const ent = Math.floor(x);
  const fr = { 0.25: '¼', 0.33: '⅓', 0.5: '½', 0.67: '⅔', 0.75: '¾' }[Math.round((x - ent) * 100) / 100];
  if (fr) return (ent || '') + fr;
  if (x > 0 && x < 1 && Math.abs(1 / x - Math.round(1 / x)) < 0.01) return `1/${Math.round(1 / x)}`; // olla dividida entre N
  return String(Math.round(x * 100) / 100).replace('.', ','); // desde gramos escritos: 0,83
}

export const normal = (s) => String(s || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();

// Comidas para repetir con un toque: las más frecuentes de los últimos 30 días (por nombre), la última versión de cada una.
// Primero lo de la comida elegida (m0; sin elegir, la de esta hora): al desayuno, lo que se suele desayunar.
// Gastos: mismo monto, categoría y detalle cuentan como el mismo.
// buscar: todo el historial que tenga cada palabra escrita (sin tildes ni mayúsculas).
// favs: nombres (normal) marcados con estrella; van primero aunque sean de hace más de 30 días.
export function recientes(items, ahora = new Date(), n = 8, tipo = 'comida', buscar = '', m0 = momento(ahora), favs = []) {
  const palabras = normal(buscar).split(/\s+/).filter(Boolean);
  const desde = palabras.length ? '' : new Date(ahora - 30 * 864e5).toISOString();
  const clave = tipo === 'gasto'
    ? (i) => `${i.cat}|${i.monto}|${normal(i.detalle)}`
    : (i) => i.estado === 'ok' && !i.rapido && normal(i.nombre); // «300 kcal» no es algo para repetir
  const fav = new Set(favs);
  const m = new Map();
  for (const i of items) {
    if (i.tipo !== tipo) continue;
    const k = clave(i);
    if (!k || (i.t < desde && !fav.has(k))) continue;
    const texto = palabras.length && normal(`${i.nombre || ''} ${i.texto || ''} ${i.cat || ''} ${i.detalle || ''}`);
    if (texto && !palabras.every((w) => texto.includes(w))) continue;
    const r = m.get(k) || { veces: 0, aEstaHora: 0, ult: i, fav: fav.has(k) };
    r.veces++;
    if (tiempoDe(i) === m0) r.aEstaHora++; // gastos: sin tiempo guardado, por la hora
    if (i.t > r.ult.t) r.ult = i;
    m.set(k, r);
  }
  return [...m.values()]
    .sort((a, b) => b.fav - a.fav || b.aEstaHora - a.aEstaHora || b.veces - a.veces || (a.ult.t < b.ult.t ? 1 : -1))
    .slice(0, n).map((r) => r.ult);
}

// Solo un número («300», «300 kcal»): calorías sin IA. null si es otra cosa.
export function kcalRapidas(texto) {
  const m = String(texto).trim().match(/^(\d{2,4})\s*(k?cal(orias|orías)?)?$/i);
  return m ? Number(m[1]) : null;
}

// Lo escrito ya se anotó antes (mismo nombre o mismo texto): la última versión, para repetirla sin IA.
export function yaAnotado(items, texto) {
  const q = normal(texto);
  let ult = null;
  for (const i of items)
    if (i.tipo === 'comida' && i.estado === 'ok' && (normal(i.nombre) === q || normal(i.texto) === q) && (!ult || i.t > ult.t)) ult = i;
  return q ? ult : null;
}

// Para la corrección: lo que se estimó, con las cantidades que dejó la persona.
export function describir(it) {
  const pr = it.porcion || 1;
  const als = alimentosDe(it).map((a) => `${a.nombre}${a.gramos ? ' ' + Math.round(a.gramos * a.q * pr) + ' g' : ''}`).join(', ');
  return `${it.nombre} · ${it.kcal} kcal (${als})`;
}

// Objetivo diario. Con perfil: Mifflin-St Jeor × actividad ± ritmo (7.700 kcal ≈ 1 kg), con piso de seguridad;
// proteína 1,8 g/kg (máx. 35 % de las kcal), grasa 27 %, carbohidratos el resto. `manual` (kcal escritas) manda.
// Sin perfil ni manual: null (sin metas). Sin perfil pero con manual: reparto 20/50/30.
export const ACTIVIDAD = [[1.2, 'Sedentaria'], [1.375, 'Ligera · 1–3 días'], [1.55, 'Moderada · 3–5 días'], [1.725, 'Alta · 6–7 días'], [1.9, 'Muy alta']];
export const RITMOS = [[-0.75, 'Bajar ¾ kg/sem'], [-0.5, 'Bajar ½ kg/sem'], [-0.25, 'Bajar ¼ kg/sem'], [0, 'Mantener'], [0.25, 'Subir ¼ kg/sem'], [0.5, 'Subir ½ kg/sem']];
// Tipo de dieta: [proteína g/kg, fracción de grasa, tope de proteína como fracción de las kcal]
export const DIETAS = [['equilibrada', 'Equilibrada'], ['proteica', 'Alta en proteína'], ['baja-carbo', 'Baja en carbohidratos']];
const REPARTO_DIETA = { equilibrada: [1.8, 0.27, 0.35], proteica: [2.2, 0.25, 0.4], 'baja-carbo': [2.0, 0.4, 0.35] };
export function metas(perfil, kg, manual = 0) {
  const { sexo, edad, altura, actividad = 1.375, ritmo = 0, dieta } = perfil || {};
  const [pkg, fg, tope] = REPARTO_DIETA[dieta] || REPARTO_DIETA.equilibrada;
  const completo = (sexo === 'h' || sexo === 'm') && edad > 0 && altura > 0 && kg > 0;
  if (!completo && !(manual > 0)) return null;
  let tdee = 0;
  let kcal = manual;
  if (completo) {
    tdee = Math.round((10 * kg + 6.25 * altura - 5 * edad + (sexo === 'h' ? 5 : -161)) * actividad);
    if (!(manual > 0)) kcal = Math.round(Math.max(sexo === 'h' ? 1500 : 1200, tdee + (ritmo * 7700) / 7) / 10) * 10;
  }
  const p = Math.round(completo ? Math.min(pkg * kg, (tope * kcal) / 4) : (0.2 * kcal) / 4);
  const g = Math.round(((completo ? fg : 0.3) * kcal) / 9);
  return { kcal, p, c: Math.max(0, Math.round((kcal - 4 * p - 9 * g) / 4)), g, tdee };
}

// ---------- progreso ----------
const sinHora = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const masDias = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

// Días seguidos con alguna comida anotada, hasta hoy (si hoy aún no, cuenta desde ayer: la racha sigue viva).
export function racha(items, hoy = new Date()) {
  const con = new Set(items.filter((i) => i.tipo === 'comida' && i.estado === 'ok').map((i) => diaClave(new Date(i.t))));
  let d = con.has(diaClave(hoy)) ? sinHora(hoy) : masDias(hoy, -1);
  let n = 0;
  while (con.has(diaClave(d))) { n++; d = masDias(d, -1); }
  return n;
}

// % de las kcal que vienen de proteína, carbohidratos y grasa (suman 100). null sin datos.
export function reparto({ p, c, g }) {
  const t = 4 * p + 4 * c + 9 * g;
  if (!(t > 0)) return null;
  const P = Math.round((400 * p) / t);
  const G = Math.round((900 * g) / t);
  return { p: P, c: 100 - P - G, g: G };
}
// Días anotados que quedaron dentro de la meta (+ el ejercicio de ese día).
export const diasEnMeta = (dias, meta) => dias.filter((x) => x.n && x.kcal <= meta + x.ej).length;

// Rachas que se celebran (días seguidos anotando).
export const HITOS_RACHA = [3, 7, 14, 30, 60, 100, 365];

// Los n días hasta hoy (el último = hoy): kcal y macros de cada uno.
export function porDia(items, hoy = new Date(), n = 7) {
  const dias = Array.from({ length: n }, (_, k) => ({ dia: masDias(hoy, k - n + 1), kcal: 0, p: 0, c: 0, g: 0, n: 0, ej: 0 }));
  const idx = new Map(dias.map((x, k) => [diaClave(x.dia), k]));
  for (const i of items) {
    if ((i.tipo !== 'comida' && i.tipo !== 'ejercicio') || i.estado !== 'ok') continue;
    const x = dias[idx.get(diaClave(new Date(i.t)))];
    if (!x) continue;
    if (i.tipo === 'ejercicio') { x.ej += Number(i.kcal) || 0; continue; } // ej = kcal quemadas
    for (const k of ['kcal', 'p', 'c', 'g']) x[k] += Number(i[k]) || 0;
    x.n++;
  }
  return dias;
}

// Pesos (uno por día, el último que se anotó) en orden.
export function registrosPeso(items) {
  const m = new Map();
  for (const i of items) if (i.tipo === 'peso' && i.kg > 0) {
    const k = diaClave(new Date(i.t));
    if (!m.has(k) || i.t > m.get(k).t) m.set(k, i);
  }
  return [...m.values()].sort((a, b) => (a.t < b.t ? -1 : 1));
}

// Cambio desde el primer peso dentro de los últimos `dias` días hasta el último. null si hay uno solo.
export function cambioPeso(lista, dias = 30) {
  if (lista.length < 2) return null;
  const ult = lista[lista.length - 1];
  const desde = masDias(new Date(ult.t), -dias).toISOString();
  const ini = lista.find((p) => p.t >= desde && p !== ult) || lista[lista.length - 2];
  return { kg: Math.round((ult.kg - ini.kg) * 10) / 10, dias: Math.max(1, Math.round((new Date(ult.t) - new Date(ini.t)) / 864e5)) };
}

// Peso meta: cuánto falta y, al ritmo actual (kg/sem), en cuántas semanas se llega. null sin meta.
export function haciaMeta(kg, meta, ritmo) {
  if (!(meta > 0) || !(kg > 0)) return null;
  const falta = Math.round((meta - kg) * 10) / 10; // negativo = bajar
  if (Math.abs(falta) < 0.3) return { falta: 0, semanas: 0 };
  const semanas = ritmo && Math.sign(ritmo) === Math.sign(falta) ? Math.ceil(falta / ritmo) : null; // en sentido contrario: nunca
  return { falta, semanas };
}

// Gasto real (como MacroFactor): lo que comió en promedio, menos el ejercicio anotado, menos lo que cambió el peso
// (tendencia por mínimos cuadrados × 7.700 kcal/kg). Necesita ≥10 días anotados y pesos que abarquen ≥14 días (de los últimos 28).
// Comparable con el tdee de la fórmula (que tampoco incluye el ejercicio anotado). null si faltan datos.
export function gastoReal(items, hoy = new Date(), n = 28) {
  const con = porDia(items, hoy, n).filter((x) => x.n);
  if (con.length < 10) return null;
  const desde = masDias(hoy, -n).toISOString();
  const pes = registrosPeso(items).filter((p) => p.t >= desde);
  if (pes.length < 2) return null;
  const xs = pes.map((p) => (new Date(p.t) - new Date(pes[0].t)) / 864e5);
  if (xs[xs.length - 1] < 14) return null;
  const mx = xs.reduce((s, x) => s + x, 0) / xs.length;
  const my = pes.reduce((s, p) => s + p.kg, 0) / pes.length;
  const pendiente = xs.reduce((s, x, i) => s + (x - mx) * (pes[i].kg - my), 0) / xs.reduce((s, x) => s + (x - mx) ** 2, 0); // kg/día
  const kcal = (sumar(con, 'kcal') - sumar(con, 'ej')) / con.length - pendiente * 7700;
  return { kcal: Math.round(kcal / 10) * 10, dias: con.length, kgSemana: Math.round(pendiente * 7 * 100) / 100 };
}

// «Si todos los días fueran como estos»: kg por semana según el promedio comido y lo que se gasta (7.700 kcal ≈ 1 kg).
export const ritmoCalorias = (promedio, tdee) => (tdee > 0 && promedio > 0 ? Math.round(((promedio - tdee) * 7 / 7700) * 100) / 100 : null);

export const kg1 = (x) => (Math.round(x * 10) / 10).toLocaleString('es-CL', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

export const pad = (n) => String(n).padStart(2, '0');
export const diaClave = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const hora = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
export const sumar = (items, campo) => items.reduce((s, i) => s + (Number(i[campo]) || 0), 0);
export const miles = (n) => Math.round(n).toLocaleString('es-CL');
export const pesos = (n) => (n < 0 ? '−$ ' : '$ ') + miles(Math.abs(n));
export const leerMonto = (s) => parseInt(String(s).replace(/\D/g, ''), 10) || 0;

const DIAS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
export const diaCorto = (d) => `${DIAS[d.getDay()]} ${d.getDate()}`;

// Comidas del día en Chile. Sin elegir una, va por la hora; `tiempo` guardado = la eligió la persona.
export const TIEMPOS = ['Desayuno', 'Almuerzo', 'Once', 'Cena', 'Snack'];
export const momento = (d) => {
  const h = d.getHours();
  return h < 5 ? 'Snack' : h < 11 ? 'Desayuno' : h < 16 ? 'Almuerzo' : h < 20 ? 'Once' : 'Cena';
};
export const tiempoDe = (i) => (TIEMPOS.includes(i.tiempo) ? i.tiempo : momento(new Date(i.t)));

// Esa comida completa del último día anterior (hasta 7 días) que la tuvo con 2 o más cosas, para copiarla de una vez.
export function comidaAnterior(items, dia, tiempo) {
  const k = diaClave(dia);
  const desde = diaClave(new Date(dia.getFullYear(), dia.getMonth(), dia.getDate() - 7));
  const porDia = new Map();
  for (const i of items) {
    if (i.tipo !== 'comida' || i.estado !== 'ok' || tiempoDe(i) !== tiempo) continue;
    const d = diaClave(new Date(i.t));
    if (d < k && d >= desde) porDia.set(d, [...(porDia.get(d) || []), i]);
  }
  const lista = porDia.get([...porDia.keys()].sort().pop());
  return lista && lista.length > 1 ? lista.sort((a, b) => (a.t < b.t ? -1 : 1)) : null;
}

// Lunes 00:00 local de la semana de d (semana lunes–domingo, como el panel de Finanzas).
export function inicioSemana(d) {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7));
  return x;
}

export function etiquetaDia(d, hoy) {
  const dif = Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()) - new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate())) / 864e5);
  if (dif === 0) return 'Hoy';
  if (dif === -1) return 'Ayer';
  return `${diaCorto(d)} ${MESES[d.getMonth()]}`;
}

export function etiquetaSemana(ini) {
  const fin = new Date(ini.getFullYear(), ini.getMonth(), ini.getDate() + 6);
  return ini.getMonth() === fin.getMonth()
    ? `${ini.getDate()}–${fin.getDate()} ${MESES[fin.getMonth()]}`
    : `${ini.getDate()} ${MESES[ini.getMonth()]} – ${fin.getDate()} ${MESES[fin.getMonth()]}`;
}

// Mismo formato que el Atajo «Gasto» → importador de Finanzas: yyyy-MM-dd HH:mm:ss;monto;categoría;detalle
export function lineaExcel(g) {
  const d = new Date(g.t);
  const limpio = (s) => String(s || '').replace(/[;\s]+/g, ' ').trim();
  return `${diaClave(d)} ${hora(d)}:${pad(d.getSeconds())};${g.monto};${limpio(g.cat)};${limpio(g.detalle)}`;
}

// Hora en que se sacó la foto (EXIF DateTimeOriginal, o DateTime) de un JPEG; null si no la trae.
export function horaExif(buf) {
  try {
    const v = new DataView(buf);
    if (v.getUint16(0) !== 0xffd8) return null;
    for (let o = 2; o + 10 <= v.byteLength; ) {
      const marca = v.getUint16(o);
      if (marca === 0xffe1 && v.getUint32(o + 4) === 0x45786966) return fechaTiff(v, o + 10); // APP1 'Exif'
      if ((marca & 0xff00) !== 0xff00 || marca === 0xffda) return null; // empezó la imagen: no hay EXIF
      o += 2 + v.getUint16(o + 2);
    }
  } catch {} // archivo cortado o raro: sin hora
  return null;
}
function fechaTiff(v, t) {
  const le = v.getUint16(t) === 0x4949; // 'II' = little endian; el iPhone usa 'MM'
  const u16 = (p) => v.getUint16(t + p, le);
  const u32 = (p) => v.getUint32(t + p, le);
  const entrada = (ifd, tag) => {
    for (let i = 0, n = u16(ifd); i < n; i++) if (u16(ifd + 2 + i * 12) === tag) return ifd + 2 + i * 12;
    return -1;
  };
  const ifd0 = u32(4);
  const pExif = entrada(ifd0, 0x8769);
  for (const [ifd, tag] of [[pExif >= 0 ? u32(pExif + 8) : -1, 0x9003], [ifd0, 0x0132]]) {
    if (ifd < 0) continue;
    const e = entrada(ifd, tag);
    if (e < 0) continue;
    const txt = String.fromCharCode(...new Uint8Array(v.buffer, v.byteOffset + t + u32(e + 8), 19));
    const m = txt.match(/^(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d):(\d\d)$/);
    if (m) return new Date(m[1], m[2] - 1, m[3], m[4], m[5], m[6]);
  }
  return null;
}
