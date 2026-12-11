// node test.mjs  → pruebas de logica.js;  node test.mjs vivo  → además 1 llamada real a OpenRouter (~US$ 0,0006)
import assert from 'node:assert/strict';
import * as L from './logica.js';

const dom = new Date(2026, 10, 22, 23, 59); // domingo 22-11-2026
assert.equal(L.diaClave(L.inicioSemana(dom)), '2026-11-16');
assert.equal(L.diaClave(L.inicioSemana(new Date(2026, 10, 23, 0, 1))), '2026-11-23'); // lunes
assert.equal(L.diaClave(L.inicioSemana(new Date(2026, 11, 2))), '2026-11-30'); // cruza mes
assert.equal(L.etiquetaSemana(new Date(2026, 10, 16)), '16–22 nov');
assert.equal(L.etiquetaSemana(new Date(2026, 10, 30)), '30 nov – 6 dic');
assert.equal(L.etiquetaDia(dom, dom), 'Hoy');
assert.equal(L.etiquetaDia(new Date(2026, 10, 21, 8), dom), 'Ayer');
assert.equal(L.etiquetaDia(new Date(2026, 10, 18), dom), 'mié 18 nov');
assert.equal(L.pesos(12300), '$ 12.300');
assert.equal(L.pesos(-2000), '−$ 2.000');
assert.equal(L.leerMonto('$ 4.500'), 4500);
assert.equal(L.leerMonto(''), 0);
assert.equal(L.lineaExcel({ t: new Date(2026, 10, 5, 9, 5, 59).toISOString(), monto: 1700, cat: 'Comida', detalle: 'pan; queso\n' }),
  '2026-11-05 09:05:59;1700;Comida;pan queso');
assert.deepEqual([7, 10, 11, 15, 16, 19, 20, 23, 1].map((h) => L.momento(new Date(2026, 10, 23, h, 59))),
  ['Desayuno', 'Desayuno', 'Almuerzo', 'Almuerzo', 'Once', 'Once', 'Cena', 'Cena', 'Snack']);
{ // comida del día elegida a mano (tiempo) o por la hora; copiar la de un día anterior
  const c = (nombre, dia, h, tiempo) => ({ tipo: 'comida', estado: 'ok', nombre, kcal: 100, tiempo, t: new Date(2026, 11, dia, h).toISOString() });
  assert.equal(L.tiempoDe(c('pan', 10, 15)), 'Almuerzo');
  assert.equal(L.tiempoDe(c('pan', 10, 15, 'Desayuno')), 'Desayuno'); // anotado tarde, pero era el desayuno
  assert.equal(L.tiempoDe(c('pan', 10, 15, 'Noche')), 'Almuerzo'); // valor desconocido: por la hora
  const hoy = new Date(2026, 11, 11, 9);
  const lista = [c('pan', 10, 8), c('café', 10, 8), c('yogurt', 10, 16, 'Snack'), c('huevo', 8, 9), c('té', 8, 9), c('jugo', 3, 8), c('leche', 3, 8),
    c('maní', 10, 11, 'Snack'), c('pan', 11, 8)];
  assert.deepEqual(L.comidaAnterior(lista, hoy, 'Desayuno').map((i) => i.nombre), ['pan', 'café']); // ayer, no el 8
  assert.deepEqual(L.comidaAnterior(lista, new Date(2026, 11, 10), 'Desayuno').map((i) => i.nombre), ['huevo', 'té']); // antes del día que se mira
  assert.deepEqual(L.comidaAnterior(lista, hoy, 'Snack').map((i) => i.nombre), ['maní', 'yogurt']); // por tiempo elegido, en orden de hora
  assert.equal(L.comidaAnterior([c('jugo', 3, 8), c('leche', 3, 8)], hoy, 'Desayuno'), null); // hace más de 7 días
  assert.equal(L.comidaAnterior([c('jugo', 4, 8), c('leche', 4, 8)], hoy, 'Desayuno').length, 2); // justo 7
  assert.equal(L.comidaAnterior(lista, hoy, 'Cena'), null);
  assert.equal(L.comidaAnterior([c('pan', 10, 8), c('té', 10, 8)].map((i, n) => ({ ...i, estado: n ? 'error' : 'ok' })), hoy, 'Desayuno'), null); // 1 sola: ya está en los recientes
  // recientes: primero lo de la comida elegida, aunque sea otra hora
  const r = [c('pan', 9, 8), c('pan', 8, 8), c('maní', 9, 21, 'Snack')];
  assert.deepEqual(L.recientes(r, hoy, 8, 'comida', '', 'Snack').map((i) => i.nombre), ['maní', 'pan']);
  assert.deepEqual(L.recientes(r, hoy).map((i) => i.nombre), ['pan', 'maní']);
  // favoritos primero (aunque sean viejos); «calorías rápidas» no se ofrecen para repetir
  const viejo = { ...c('Pastel', 1, 13), t: new Date(2026, 9, 1).toISOString() };
  const rr = [...r, viejo, { ...c('Calorías rápidas', 10, 9), rapido: true }];
  assert.deepEqual(L.recientes(rr, hoy, 8, 'comida', '', 'Desayuno', ['pastel']).map((i) => i.nombre), ['Pastel', 'pan', 'maní']);
  assert.deepEqual(L.recientes(rr, hoy).map((i) => i.nombre), ['pan', 'maní']);
  assert.deepEqual(['300', ' 450 kcal', '90cal', '1200 calorías', '5', '300 g de arroz', '12345'].map(L.kcalRapidas), [300, 450, 90, 1200, null, null, null]);
}
assert.equal(L.sumar([{ kcal: 650 }, { kcal: '325' }, {}], 'kcal'), 975);
{ // metas: hombre 25 años, 175 cm, 75 kg, actividad ligera → BMR 1.723,75, TDEE 2.370
  const h = { sexo: 'h', edad: 25, altura: 175, actividad: 1.375 };
  assert.deepEqual(L.metas(h, 75), { kcal: 2370, p: 135, c: 298, g: 71, tdee: 2370 });
  assert.equal(L.metas({ ...h, ritmo: -0.5 }, 75).kcal, 1820); // −550/día
  assert.equal(L.metas({ ...h, ritmo: -0.75, actividad: 1.2 }, 50).kcal, 1500); // piso de seguridad
  assert.equal(L.metas({ sexo: 'm', edad: 30, altura: 160, actividad: 1.2, ritmo: -0.75 }, 50).kcal, 1200);
  assert.equal(L.metas({ ...h, ritmo: 0.25 }, 75).kcal, 2650);
  const man = L.metas(h, 75, 2000); // escrita a mano: manda, macros con el peso
  assert.deepEqual([man.kcal, man.p, man.g, man.tdee], [2000, 135, 60, 2370]);
  assert.equal(L.metas(h, 0), null); // sin peso
  assert.equal(L.metas({}, 75), null);
  assert.deepEqual(L.metas(null, 0, 2000), { kcal: 2000, p: 100, c: 249, g: 67, tdee: 0 }); // solo manual: 20/50/30
  assert.ok(L.metas(h, 120).p <= (0.35 * L.metas(h, 120).kcal) / 4 + 1); // proteína con tope
  assert.deepEqual(L.metas({ ...h, dieta: 'proteica' }, 75), { kcal: 2370, p: 165, c: 279, g: 66, tdee: 2370 }); // 2,2 g/kg, 25 % grasa
  assert.deepEqual(L.metas({ ...h, dieta: 'baja-carbo' }, 75), { kcal: 2370, p: 150, c: 206, g: 105, tdee: 2370 }); // 40 % grasa
  assert.deepEqual(L.metas({ ...h, dieta: 'otra' }, 75), L.metas(h, 75)); // desconocida: equilibrada
  // peso meta
  assert.deepEqual(L.haciaMeta(74.6, 70, -0.5), { falta: -4.6, semanas: 10 });
  assert.deepEqual(L.haciaMeta(74.6, 70, 0.2), { falta: -4.6, semanas: null }); // subiendo: así no llega
  assert.deepEqual(L.haciaMeta(70.2, 70, -0.5), { falta: 0, semanas: 0 }); // ya está
  assert.deepEqual(L.haciaMeta(60, 65, 0.25), { falta: 5, semanas: 20 });
  assert.equal(L.haciaMeta(74, 0, -0.5), null);
}
{ // progreso: racha, días, pesos, ritmo
  const c = (dia, kcal = 500, estado = 'ok') => ({ tipo: 'comida', estado, kcal, p: 10, c: 50, g: 20, t: new Date(2026, 11, dia, 13).toISOString() });
  const hoy = new Date(2026, 11, 11, 20);
  assert.equal(L.racha([c(11), c(10), c(9), c(7)], hoy), 3);
  assert.equal(L.racha([c(10), c(9)], hoy), 2); // hoy aún nada: sigue viva desde ayer
  assert.equal(L.racha([c(9)], hoy), 0);
  assert.equal(L.racha([c(11, 500, 'error')], hoy), 0); // solo lo estimado cuenta
  const d = L.porDia([c(11), c(11, 300), c(9), c(1)], hoy, 7);
  assert.deepEqual(d.map((x) => x.kcal), [0, 0, 0, 0, 500, 0, 800]);
  assert.equal(L.diaClave(d[0].dia), '2026-12-05');
  assert.deepEqual([d[6].p, d[6].n], [20, 2]);
  const ej = (dia, kcal, estado = 'ok') => ({ tipo: 'ejercicio', estado, kcal, nombre: 'Trote', t: new Date(2026, 11, dia, 7).toISOString() });
  const d2 = L.porDia([c(11), ej(11, 300), ej(11, 99, 'pendiente'), ej(10, 200)], hoy, 7);
  assert.deepEqual([d2[6].kcal, d2[6].ej, d2[6].n, d2[5].ej, d2[5].n], [500, 300, 1, 200, 0]); // el ejercicio no cuenta como día anotado
  assert.deepEqual(L.recientes([ej(10, 200), ej(11, 300), ej(9, 99, 'error')], hoy, 5, 'ejercicio').map((i) => i.kcal), [300]); // por nombre, la última
  const cuerpoE = L.cuerpoEjercicio({ texto: 'trote 30 min', kg: 74.6 });
  assert.ok(cuerpoE.messages[0].content[0].text.includes('74.6 kg') && cuerpoE.messages[0].content[1].text === 'trote 30 min');
  assert.ok(L.cuerpoEjercicio({ texto: 'x' }).messages[0].content[0].text.includes('70 kg')); // sin peso
  assert.deepEqual(L.leerEjercicio({ choices: [{ message: { content: '{"nombre":"Trote suave","minutos":30,"kcal":301.6}' } }] }), { nombre: 'Trote suave', minutos: 30, kcal: 302 });
  assert.throws(() => L.leerEjercicio({ choices: [{ message: { content: '{"nombre":"x","minutos":0,"kcal":0}' } }] }));
  // «¿Qué como?»: porción de lo que queda para esa comida
  const m = { kcal: 2000, p: 140, c: 200, g: 60 };
  const nada = { kcal: 0, p: 0, c: 0, g: 0 };
  assert.deepEqual(L.objetivoComida(m, nada, 'Almuerzo'), { kcal: 840, p: 59, c: 84, g: 25 }); // 35 % × 1,2
  assert.equal(L.objetivoComida(m, { kcal: 1500, p: 100, c: 150, g: 40 }, 'Almuerzo').kcal, 500); // no más de lo que queda
  assert.equal(L.objetivoComida(m, { kcal: 900, p: 60, c: 90, g: 30 }, 'Cena').kcal, 1100); // la cena puede usar todo
  assert.equal(L.objetivoComida(m, { kcal: 900, p: 60, c: 90, g: 30 }, 'Cena', 300).kcal, 1400); // + ejercicio
  assert.equal(L.objetivoComida(m, { kcal: 1960, p: 150, c: 200, g: 60 }, 'Snack'), null);
  assert.equal(L.objetivoComida(m, { kcal: 1000, p: 150, c: 100, g: 30 }, 'Cena').p, 0); // proteína ya cubierta
  const sug = L.leerSugerencias({ choices: [{ message: { content: JSON.stringify({ opciones: [
    { nombre: 'Pollo con arroz', alimentos: [{ nombre: 'pollo', gramos: 150, kcal: 250, proteina: 45, carbohidratos: 0, grasa: 7 }, { nombre: 'arroz', gramos: 150, kcal: 195, proteina: 4, carbohidratos: 42, grasa: 0 }] },
    { nombre: 'vacía', alimentos: [] },
    { nombre: 'Huevos', alimentos: [{ nombre: 'huevo', gramos: 100, kcal: 155, proteina: 13, carbohidratos: 1, grasa: 11 }] }] }) } }] });
  assert.deepEqual(sug.map((s) => [s.nombre, s.kcal, s.p]), [['Pollo con arroz', 445, 49], ['Huevos', 155, 13]]); // la vacía se descarta
  const cs = L.cuerpoSugerencias({ tiempo: 'Cena', obj: { kcal: 600, p: 40, c: 60, g: 20 }, frecuentes: ['Pan con palta'], evitar: ['Huevos'] });
  assert.ok(/cena.*600 kcal.*Pan con palta.*No repitas: Huevos/s.test(cs.messages[0].content[0].text));
  // nutricionista: contexto en una línea y respuesta en texto
  const ctx = L.contexto({ m, comidas: [{ nombre: 'Porotos', kcal: 600, p: 30, c: 80, g: 15 }], quemadas: 200, promedio: 1850, kg: 74.6, pesoMeta: 70,
    ahora: new Date(2026, 11, 11, 13, 5) });
  assert.equal(ctx, 'meta 2000 kcal (P 140 g, C 200 g, G 60 g); hoy comí 600 kcal (P 30 g, C 80 g, G 15 g); ejercicio 200 kcal; ' +
    'me quedan 1600 kcal; comidas de hoy: Porotos 600 kcal; promedio últimos 7 días 1850 kcal; peso 74.6 kg, meta 70 kg; son las 13:05 (almuerzo)');
  assert.ok(L.contexto({ m: null, comidas: [] }).startsWith('sin meta definida; hoy comí 0 kcal'));
  const cq = L.cuerpoPregunta({ pregunta: '¿pizza?', contexto: ctx });
  assert.equal(cq.messages[1].content, `Mis datos: ${ctx}\n\nPregunta: ¿pizza?`);
  assert.equal(L.leerRespuesta({ choices: [{ message: { content: '  Sí, te alcanza.  ' } }] }), 'Sí, te alcanza.');
  assert.throws(() => L.leerRespuesta({ choices: [{ message: { content: '' } }] }));
  // resumen semanal
  const sem = L.porDia([{ tipo: 'comida', estado: 'ok', kcal: 1800, p: 90, c: 200, g: 60, t: new Date(2026, 11, 11, 13).toISOString() },
    { tipo: 'ejercicio', estado: 'ok', kcal: 300, t: new Date(2026, 11, 10, 7).toISOString() }], new Date(2026, 11, 11, 20), 7);
  const cs7 = L.contextoSemana({ dias: sem, m, cambio: { kg: -0.8, dias: 7 }, racha: 1, kg: 74.6, pesoMeta: 70 });
  assert.ok(cs7.startsWith('meta diaria 2000 kcal (P 140 g, C 200 g, G 60 g); últimos 7 días: sáb 5: sin anotar;'), cs7);
  assert.ok(cs7.includes('jue 10: sin anotar, ejercicio 300 kcal; vie 11: 1800 kcal (P 90, C 200, G 60); promedio de los días anotados 1800 kcal'), cs7);
  assert.ok(cs7.endsWith('racha actual 1 días; peso 74.6 kg (-0.8 kg en 7 días), meta 70 kg'), cs7);
  // plan del día: lo que queda, repartido entre las comidas que faltan
  const po = L.planObjetivos(m, { kcal: 500, p: 30, c: 60, g: 15 }, 0, ['Almuerzo', 'Once', 'Cena']); // queda 1.500; 35:15:25
  assert.deepEqual(po.map((o) => [o.tiempo, o.kcal]), [['Almuerzo', 700], ['Once', 300], ['Cena', 500]]);
  assert.deepEqual([po[0].p, po[0].c, po[0].g], [51, 65, 21]);
  assert.equal(L.planObjetivos(m, { kcal: 1950, p: 0, c: 0, g: 0 }, 0, ['Once', 'Cena']).length, 0); // casi nada: sin plan
  const cp = L.cuerpoPlan({ objs: po, frecuentes: ['Pan con palta'] });
  assert.deepEqual(cp.response_format.json_schema.schema.properties.comidas.items.properties.tiempo.enum, ['Almuerzo', 'Once', 'Cena']);
  const al = (kcal) => [{ nombre: 'x', gramos: 100, kcal, proteina: 1, carbohidratos: 1, grasa: 1 }];
  const pl = L.leerPlan({ choices: [{ message: { content: JSON.stringify({ comidas: [
    { tiempo: 'Almuerzo', nombre: 'Porotos', alimentos: al(650) }, { tiempo: 'Almuerzo', nombre: 'Otra', alimentos: al(1) },
    { tiempo: 'Desayuno', nombre: 'No pedida', alimentos: al(1) }, { tiempo: 'Once', nombre: 'Vacía', alimentos: [] },
    { tiempo: 'Cena', nombre: 'Tortilla', alimentos: al(480) }] }) } }] }, ['Almuerzo', 'Once', 'Cena']);
  assert.deepEqual(pl.map((p) => [p.tiempo, p.nombre, p.kcal]), [['Almuerzo', 'Porotos', 650], ['Cena', 'Tortilla', 480]]);
  const pe = (dia, kg, h = 8) => ({ tipo: 'peso', kg, t: new Date(2026, 10, dia, h).toISOString() });
  const lista = L.registrosPeso([pe(30, 75), pe(1, 80), pe(20, 76, 7), pe(20, 76.4, 9), { tipo: 'comida', t: pe(2, 1).t }]);
  assert.deepEqual(lista.map((p) => p.kg), [80, 76.4, 75]); // uno por día: el último de ese día
  assert.deepEqual(L.cambioPeso(lista, 30), { kg: -5, dias: 29 });
  assert.deepEqual(L.cambioPeso(lista, 14), { kg: -1.4, dias: 10 });
  assert.deepEqual(L.cambioPeso(lista, 3), { kg: -1.4, dias: 10 }); // nada en la ventana: contra el anterior
  assert.equal(L.cambioPeso(lista.slice(0, 1)), null);
  assert.equal(L.ritmoCalorias(1820, 2370), -0.5);
  assert.equal(L.ritmoCalorias(0, 2370), null);
  assert.equal(L.kg1(74), '74,0');
  assert.deepEqual(L.reparto({ p: 135, c: 298, g: 71 }), { p: 23, c: 50, g: 27 }); // la meta de 2.370
  assert.equal(L.reparto({ p: 0, c: 0, g: 0 }), null);
  assert.equal(L.diasEnMeta([{ n: 1, kcal: 1900, ej: 0 }, { n: 1, kcal: 2100, ej: 200 }, { n: 1, kcal: 2100, ej: 0 }, { n: 0, kcal: 0, ej: 0 }], 2000), 2);
  { // gasto real: 2.000 kcal/día, bajando ½ kg/sem (+ 200 de ejercicio cada día) → 2.000 − 200 + 0,0714×7.700 ≈ 2.350
    const hoy28 = new Date(2026, 11, 28, 21);
    const its = [];
    for (let k = 0; k < 28; k++) {
      const t = new Date(2026, 11, 28 - k, 13).toISOString();
      its.push({ tipo: 'comida', estado: 'ok', kcal: 2000, p: 0, c: 0, g: 0, t }, { tipo: 'ejercicio', estado: 'ok', kcal: 200, t });
      if (k % 3 === 0) its.push({ tipo: 'peso', kg: 80 - (0.5 / 7) * (27 - k) + (k % 2 ? 0.3 : -0.3), t: new Date(2026, 11, 28 - k, 8).toISOString() }); // con ruido
    }
    const gr = L.gastoReal(its, hoy28);
    assert.ok(Math.abs(gr.kcal - 2350) <= 60 && gr.dias === 28 && Math.abs(gr.kgSemana + 0.5) < 0.08, JSON.stringify(gr));
    assert.equal(L.gastoReal(its.filter((i) => i.tipo !== 'peso' || i.t > new Date(2026, 11, 20).toISOString()), hoy28), null); // pesos de < 14 días
    assert.equal(L.gastoReal(its.filter((i) => i.tipo !== 'comida' || i.t > new Date(2026, 11, 20).toISOString()), hoy28), null); // < 10 días anotados
  }
}
const est = L.leerEstimacion({ choices: [{ message: { content: '```json\n{"nombre":"Arroz con pollo","alimentos":[' +
  '{"nombre":"arroz","gramos":150,"kcal":195.4,"proteina":4,"carbohidratos":42,"grasa":-1,"fibra":1,"azucar":0,"sodio":8},' +
  '{"nombre":"pollo","gramos":120,"kcal":198,"proteina":37,"carbohidratos":0,"grasa":4}]}\n```' } }] }); // sin fibra/azúcar/sodio: 0
assert.equal(est.nombre, 'Arroz con pollo');
assert.deepEqual(est.alimentos[0], { nombre: 'arroz', gramos: 150, kcal: 195, p: 4, c: 42, g: 0, fib: 1, azu: 0, sod: 8, q: 1 });
assert.deepEqual(L.totales(est), { kcal: 393, p: 41, c: 42, g: 4, fib: 1, azu: 0, sod: 8 });
assert.equal(est.kcal, 393);
est.alimentos[0].q = 0.5; // media porción de arroz
assert.deepEqual(L.totales(est), { kcal: 296, p: 39, c: 21, g: 4, fib: 1, azu: 0, sod: 4 });
assert.deepEqual(L.totales({ ...est, porcion: 0.5 }), { kcal: 148, p: 20, c: 11, g: 2, fib: 0, azu: 0, sod: 2 });
assert.deepEqual(L.totales({ alimentos: [{ kcal: 100, p: 1, c: 2, g: 3, q: 1 }] }), { kcal: 100, p: 1, c: 2, g: 3, fib: 0, azu: 0, sod: 0 }); // registro viejo
assert.equal(L.describir({ ...est, ...L.totales(est) }), 'Arroz con pollo · 296 kcal (arroz 75 g, pollo 120 g)');
assert.deepEqual(L.alimentosDe({ nombre: 'Pan', kcal: 250, p: 8, c: 48, g: 1 }), [{ nombre: 'Pan', gramos: 0, kcal: 250, p: 8, c: 48, g: 1, q: 1 }]);
assert.equal(L.paso(1, -1), 0.75);
assert.equal(L.paso(1, 1), 1.5);
assert.equal(L.paso(0, -1), 0);
assert.equal(L.paso(4, 1), 4);
assert.equal(L.paso(1.2, 1), 1.5); // fuera de la lista: al siguiente
assert.deepEqual([0, 0.25, 0.5, 1, 1.5, 2.75, 1.2, 1 / 3, 2 / 3, 5 / 6].map(L.fraccion), ['0', '¼', '½', '1', '1½', '2¾', '1,2', '⅓', '⅔', '0,83']);
assert.deepEqual([1 / 6, 1 / 8, 0.2].map(L.fraccion), ['1/6', '1/8', '1/5']);
{
  const c = (nombre, dia, estado = 'ok') => ({ tipo: 'comida', estado, nombre, t: new Date(2026, 10, dia, 13).toISOString() });
  const lista = [c('Pan con palta', 20), c('pan con palta ', 22), c('Yogurt', 23), c('Pastel', 1), c('Foto', 23, 'error'),
    { tipo: 'gasto', t: new Date(2026, 10, 23).toISOString() }];
  const r = L.recientes(lista, new Date(2026, 10, 23, 20));
  assert.deepEqual(r.map((i) => i.nombre), ['pan con palta ', 'Yogurt', 'Pastel']); // más veces primero, la última versión
  assert.equal(L.recientes(lista, new Date(2026, 11, 25)).length, 0); // más de 30 días
  // buscar: todo el historial, sin tildes ni mayúsculas, palabras en cualquier orden, también en lo que se escribió
  lista.push({ ...c('Plátano', 2), texto: '1 banana grande' });
  const b = (q, hoy = new Date(2026, 10, 23, 20)) => L.recientes(lista, hoy, 8, 'comida', q).map((i) => i.nombre);
  assert.deepEqual(b('PALTA pan'), ['pan con palta ']);
  assert.deepEqual(b('platano', new Date(2027, 5, 1)), ['Plátano']);
  assert.deepEqual(b('banana'), ['Plátano']);
  assert.deepEqual(b('foto'), []); // las fallidas no se repiten
  assert.deepEqual(b('  '), ['pan con palta ', 'Yogurt', 'Plátano', 'Pastel']); // solo espacios = sin buscar
  // a la hora del desayuno, primero lo desayunado aunque se haya comido menos veces
  lista.push({ tipo: 'comida', estado: 'ok', nombre: 'Café con leche', t: new Date(2026, 10, 21, 8).toISOString() });
  assert.deepEqual(L.recientes(lista, new Date(2026, 10, 23, 9)).map((i) => i.nombre), ['Café con leche', 'pan con palta ', 'Yogurt', 'Plátano', 'Pastel']);
  assert.equal(L.recientes(lista, new Date(2026, 10, 23, 13))[0].nombre, 'pan con palta ');
  // escribir algo ya anotado: la última versión (por nombre o por lo escrito), sin tildes ni mayúsculas
  assert.equal(L.yaAnotado(lista, 'PAN CON PALTA').t, new Date(2026, 10, 22, 13).toISOString());
  assert.equal(L.yaAnotado(lista, '1 Banana Grande ').nombre, 'Plátano');
  assert.equal(L.yaAnotado(lista, 'pan con palta y huevo'), null); // parecido no basta: eso lo estima la IA
  assert.equal(L.yaAnotado(lista, 'foto'), null); // las fallidas no
  assert.equal(L.yaAnotado([{ tipo: 'comida', estado: 'ok', nombre: 'Pan' }], '   '), null);
  const g = (monto, cat, detalle, dia) => ({ tipo: 'gasto', monto, cat, detalle, t: new Date(2026, 10, dia, 13).toISOString() });
  const gs = [g(4500, 'Comida', 'almuerzo', 20), g(4500, 'Comida', 'Almuerzo ', 21), g(20000, 'Combustible', '', 21), g(4500, 'Super', 'almuerzo', 22)];
  assert.deepEqual(L.recientes(gs, new Date(2026, 10, 23), 8, 'gasto').map((i) => `${i.cat} ${i.monto}`),
    ['Comida 4500', 'Super 4500', 'Combustible 20000']);
}
assert.throws(() => L.leerEstimacion({ choices: [{ message: { content: '{"nombre":"x","alimentos":[]}' } }] }));
{ // código de barras → Open Food Facts
  assert.ok(L.eanValido('7801610001196') && L.eanValido('7802800533343') && L.eanValido('96385074') && L.eanValido('036000291452'));
  assert.ok(!L.eanValido('7801610001195') && !L.eanValido('780161000119') && !L.eanValido('') && !L.eanValido('abc'));
  const leer = (codigo) => L.leerEstimacion({ choices: [{ message: { content: JSON.stringify({ nombre: 'Agua mineral', codigo,
    alimentos: [{ nombre: 'agua', gramos: 500, kcal: 0, proteina: 0, carbohidratos: 0, grasa: 0 }] }) } }] });
  assert.equal(leer('7 801610 001196').codigo, '7801610001196'); // espacios como vienen impresos
  assert.equal(leer('7801610001195').codigo, undefined); // dígito mal leído: se descarta
  // respuesta real de OFF (24-11-2026), recortada
  const coca = { status: 1, product: { product_name: 'Coca-Cola', product_quantity: 350, serving_quantity: 350,
    nutriments: { 'energy-kcal_100g': 44, proteins_100g: 0, carbohydrates_100g: 11, fat_100g: 0, sugars_100g: 10.6, sodium_100g: 0.01 } } };
  const r = L.conOFF(leer('7801610001196'), coca);
  assert.equal(r.nombre, 'Coca-Cola');
  assert.deepEqual(r.alimentos, [{ nombre: 'Coca-Cola', gramos: 350, kcal: 154, p: 0, c: 39, g: 0, fib: 0, azu: 37, sod: 35, q: 1 }]); // sodio: g/100 g → mg
  assert.equal(r.kcal, 154);
  assert.deepEqual([r.azu, r.sod], [37, 35]);
  const sin = (cambio) => L.conOFF(leer('7801610001196'), { ...coca, product: { ...coca.product, ...cambio } });
  assert.equal(sin({ serving_quantity: undefined, product_quantity: '160' }).alimentos[0].gramos, 160); // sin porción: el envase
  assert.equal(sin({ serving_quantity: undefined, product_quantity: 1000 }).alimentos[0].gramos, 500); // envase grande: lo que vio la IA
  assert.equal(sin({ serving_quantity: '', product_quantity: '' }).alimentos[0].gramos, 500);
  assert.equal(sin({ nutriments: {} }), null); // sin kcal: queda la IA
  assert.equal(sin({ nutriments: { 'energy-kcal_100g': '' } }), null);
  assert.equal(sin({ product_name: '' }).nombre, 'agua');
  assert.equal(L.conOFF(leer('7801610001196'), { status: 0 }), null); // no está en OFF
  assert.equal(L.conOFF(est, coca), null); // la IA vio un plato con varios alimentos: no se reemplaza
  // escáner del teléfono: sin IA
  const d = L.deCodigo('7801610001196', coca);
  assert.deepEqual([d.nombre, d.codigo, d.kcal, d.alimentos[0].gramos], ['Coca-Cola', '7801610001196', 154, 350]);
  assert.equal(L.deCodigo('7801610001196', { status: 1, product: { product_quantity: 1000, nutriments: { 'energy-kcal_100g': 360 } } }).kcal, 360); // envase grande: 100 g
  assert.equal(L.deCodigo('7801610001196', { status: 1, product: { nutriments: { 'energy-kcal_100g': 50 } } }).nombre, 'Producto'); // sin nombre
  assert.equal(L.deCodigo('7801610001196', { status: 0 }), null);
}
{ // hora de la foto (EXIF): JPEG mínimo con APP1 Exif armado a mano, 'MM' (iPhone) e 'II'
  const jpeg = ({ le = false, original = '2026:11:23 13:20:05', dt = '2026:11:20 08:00:00' } = {}) => {
    const b = [];
    const w16 = (x) => (le ? b.push(x & 255, x >> 8) : b.push(x >> 8, x & 255));
    const w32 = (x) => (le ? b.push(x & 255, (x >> 8) & 255, (x >> 16) & 255, x >>> 24) : b.push(x >>> 24, (x >> 16) & 255, (x >> 8) & 255, x & 255));
    const asc = (s) => b.push(...[...s].map((c) => c.charCodeAt(0)), 0);
    // cabecera(8) · IFD0 en 8: 2 entradas → 38 · IFD Exif en 38: 1 entrada → 56 · textos en 56 y 76
    b.push(...(le ? [0x49, 0x49] : [0x4d, 0x4d])); w16(42); w32(8);
    w16(2); w16(0x0132); w16(2); w32(20); w32(56); w16(0x8769); w16(4); w32(1); w32(38); w32(0);
    w16(1); w16(0x9003); w16(2); w32(20); w32(76); w32(0);
    asc(dt); asc(original);
    const app1 = [0xff, 0xe1, ((b.length + 8) >> 8) & 255, (b.length + 8) & 255, 0x45, 0x78, 0x69, 0x66, 0, 0, ...b];
    return new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, ...app1, 0xff, 0xda, 0, 2]).buffer;
  };
  const f = (d) => d && `${L.diaClave(d)} ${L.hora(d)}:${L.pad(d.getSeconds())}`;
  assert.equal(f(L.horaExif(jpeg())), '2026-11-23 13:20:05');
  assert.equal(f(L.horaExif(jpeg({ le: true }))), '2026-11-23 13:20:05');
  assert.equal(f(L.horaExif(jpeg({ original: 'x'.repeat(19) }))), '2026-11-20 08:00:00'); // sin original: DateTime
  assert.equal(L.horaExif(new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0, 2]).buffer), null); // sin EXIF
  assert.equal(L.horaExif(new Uint8Array([1, 2, 3]).buffer), null); // no es JPEG
  assert.equal(L.horaExif(jpeg().slice(0, 40)), null); // cortado
}
const cuerpo = L.cuerpoEstimacion({ texto: 'x', anterior: 'Pan · 250 kcal', correccion: 'eran 2' });
assert.equal(cuerpo.messages[0].content.length, 3);
assert.equal(cuerpo.max_tokens, 4096); // sin tope, con poco saldo OpenRouter rechaza por reserva (402 in_flight)
console.log('logica.js: ok');

{ // recordatorio.js (script clásico del service worker)
  const vm = await import('node:vm');
  const { readFileSync } = await import('node:fs');
  const ctx = { self: {} };
  vm.runInNewContext(readFileSync(new URL('./recordatorio.js', import.meta.url), 'utf8'), ctx);
  const R = ctx.self.textoRecordatorio;
  const a = (h, kcal, dia = 24) => ({ tipo: 'comida', estado: 'ok', kcal, t: new Date(2026, 10, dia, h).toISOString() });
  const g = (monto, dia) => ({ tipo: 'gasto', monto, t: new Date(2026, 10, dia, 12).toISOString() });
  const ahora13 = new Date(2026, 10, 24, 13, 45); // martes
  const ahora20 = new Date(2026, 10, 24, 20, 45);
  const sinNada = R('almuerzo', [], {}, ahora13);
  assert.equal(sinNada.titulo, '¿Qué almorzaste?');
  assert.equal(sinNada.cuerpo, 'Hoy no has anotado nada.');
  assert.deepEqual({ ...R('almuerzo', [a(8, 400)], {}, ahora13) }, { titulo: '¿Qué almorzaste?', cuerpo: 'Vas en 400 kcal hoy.' });
  assert.deepEqual({ ...R('almuerzo', [a(8, 400), a(13, 800)], { meta: 2000 }, ahora13) }, { titulo: 'Hoy vas en 1.200 kcal', cuerpo: 'Quedan 800.' });
  assert.equal(R('almuerzo', [a(13, 800, 23)], {}, ahora13).cuerpo, 'Hoy no has anotado nada.'); // ayer no cuenta
  // noche: gastos desde el lunes 23 (el domingo 22 no cuenta)
  const noche = R('cena', [a(13, 800), g(5000, 22), g(4500, 23), g(2000, 24)], { presupuesto: 30000 }, ahora20);
  assert.deepEqual({ ...noche }, { titulo: '¿Qué comiste en la tarde?', cuerpo: 'Vas en 800 kcal hoy. Quedan $ 23.500 esta semana.' });
  assert.equal(R('cena', [a(19, 500), g(40000, 24)], { presupuesto: 30000, meta: 400 }, ahora20).cuerpo, '100 sobre la meta. Te pasaste $ 10.000 esta semana.');
  console.log('recordatorio.js: ok');
}

if (process.argv[2] === 'vivo') {
  const { readFileSync } = await import('node:fs');
  const clave = readFileSync(`${process.env.HOME}/.config/comida/clave_openrouter`, 'utf8').trim();
  const t0 = Date.now();
  const r = await fetch(L.URL_API, {
    method: 'POST',
    headers: { Authorization: `Bearer ${clave}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(L.cuerpoEstimacion({ texto: '2 marraquetas con palta' })),
  });
  assert.equal(r.status, 200, await r.clone().text());
  const e = L.leerEstimacion(await r.json());
  assert.ok(e.kcal > 200 && e.kcal < 1500, JSON.stringify(e));
  assert.ok(e.alimentos.length >= 2, 'debería separar pan y palta: ' + JSON.stringify(e.alimentos));
  console.log('vivo:', e, `${Date.now() - t0} ms`);
}
