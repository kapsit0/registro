# ¿La v actual abre bien los datos de un teléfono en v24? Datos con la forma de v24 en IndexedDB, sin IA.
# MOTOR=chrome|webkit uv run --with playwright python e2e_migracion.py <carpeta app> <carpeta capturas>
import functools, http.server, json, os, re, sys, threading
from datetime import datetime
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

h = functools.partial(http.server.SimpleHTTPRequestHandler, directory=sys.argv[1])
http.server.SimpleHTTPRequestHandler.log_message = lambda *a: None
srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), h)
threading.Thread(target=srv.serve_forever, daemon=True).start()
URL = f"http://127.0.0.1:{srv.server_port}/"
OUT = Path(sys.argv[2]); OUT.mkdir(exist_ok=True)

# como los guardaba la v24: comidas sin 'tiempo', una de madrugada (grupo «Noche»), una antiquísima sin alimentos,
# una foto con error, gastos; cfg con meta escrita a mano y sin perfil
SEMILLA = """() => new Promise(ok => { const r = indexedDB.open('registro', 2);
  r.onupgradeneeded = () => { r.result.createObjectStore('items', { keyPath: 'id' }); r.result.createObjectStore('ajustes'); };
  r.onsuccess = () => { const t = r.result.transaction('items', 'readwrite'); const s = t.objectStore('items');
    const hoy = (h, m = 0) => { const d = new Date(); d.setHours(h, m, 0, 0); return d.toISOString(); };
    const al = (nombre, gramos, kcal, p, c, g, q = 1) => ({ nombre, gramos, kcal, p, c, g, q });
    const plato = (id, t, nombre, als, porcion = 1) => { const tot = (k) => Math.round(als.reduce((x, a) => x + a[k] * a.q, 0) * porcion);
      return { id, tipo: 'comida', t, estado: 'ok', nota: '', nombre, texto: nombre.toLowerCase(), alimentos: als, porcion, kcal: tot('kcal'), p: tot('p'), c: tot('c'), g: tot('g') }; };
    s.put(plato('a', hoy(8, 15), 'Pan con palta', [al('marraqueta', 100, 270, 9, 55, 1), al('palta', 50, 80, 1, 4, 7)]));
    s.put(plato('b', hoy(13, 40), 'Porotos con riendas', [al('porotos', 250, 330, 20, 55, 2), al('tallarines', 100, 160, 6, 32, 1)], 0.75));
    s.put(plato('c', hoy(2, 10), 'Galletas', [al('galletas', 40, 190, 3, 26, 8)]));
    s.put({ id: 'viejo', tipo: 'comida', t: hoy(11, 0), estado: 'ok', nombre: 'Completo', kcal: 450, p: 15, c: 40, g: 25 });
    s.put({ id: 'malo', tipo: 'comida', t: hoy(12, 0), estado: 'error', nota: 'error 400', foto: 'data:image/jpeg;base64,AAAA' });
    const ayer = new Date(Date.now() - 864e5).toISOString();
    s.put(plato('d', ayer, 'Pan con palta', [al('marraqueta', 100, 270, 9, 55, 1), al('palta', 50, 80, 1, 4, 7)]));
    s.put({ id: 'g1', tipo: 'gasto', t: hoy(9, 30), monto: 4500, cat: 'Comida', detalle: 'almuerzo' });
    s.put({ id: 'g2', tipo: 'gasto', t: hoy(10, 0), monto: 20000, cat: 'Combustible', detalle: '' });
    t.oncomplete = ok; }; })"""

errores = []
with sync_playwright() as p:
    motor = os.environ.get("MOTOR", "chrome")
    if motor == "webkit":
        nav = p.webkit.launch(); ctx = nav.new_context(**{**p.devices["iPhone 15"], "accept_downloads": True})
    else:
        nav = p.chromium.launch(channel="chrome"); ctx = nav.new_context(viewport={"width": 390, "height": 844}, accept_downloads=True)
    ctx.add_init_script("delete Navigator.prototype.canShare; delete Navigator.prototype.share")
    pg = ctx.new_page()
    pg.on("pageerror", lambda e: errores.append(str(e)))
    pg.on("console", lambda m: m.type == "error" and errores.append(m.text))
    pg.goto(URL + "?semilla")  # primera carga: aún sin datos (como un teléfono antes de actualizar)
    pg.evaluate("localStorage.clear(); localStorage.setItem('cfg', JSON.stringify({presupuesto: 30000, meta: 2000, categorias: ['Comida','Combustible','Super','Misc','Rocío'], clave: ''})); localStorage.setItem('tab', 'comida')")
    pg.evaluate(SEMILLA)
    pg.reload()
    # novedades una vez, con «Definir objetivo» (sin perfil, la meta escrita sí da metas: el botón se oculta)
    expect(pg.locator("#novedades")).to_be_visible()
    pg.screenshot(path=OUT / f"mig-{motor}-1.png")
    pg.click("#novedades button.primario")
    # hoy: 270+80 + (330+160)·0,75 + 190 + 450 = 1.358 kcal; grupos por la hora; la de las 02:10 (antes «Noche») va a Snack
    expect(pg.locator("#c-kcal")).to_have_text("1.358")
    grupos = pg.locator("#c-lista ul:has(li[data-id]) li.grupo span:first-child").all_inner_texts()  # v46: las vacías también salen
    assert [g.lower() for g in grupos] == ["desayuno", "almuerzo", "snack"], grupos
    expect(pg.locator("#c-lista li[data-id]")).to_have_count(5)
    expect(pg.locator("#c-metas > div")).to_have_count(3)  # meta escrita a mano → metas 20/50/30
    expect(pg.locator("#c-micros")).to_be_hidden()  # los registros viejos no traen fibra/azúcar/sodio
    expect(pg.locator("#c-lista li[data-id='malo']")).to_contain_text("error 400")
    # editar el antiquísimo (sin alimentos): porciones con un solo alimento, ½ → 225
    pg.click("#c-lista li[data-id='viejo']")
    pg.click("#editar [data-porc='0.5']"); expect(pg.locator("#editar [name=kcal]")).to_have_value("225")
    pg.click("#editar button[value=guardar]")
    expect(pg.locator("#c-kcal")).to_have_text("1.133")
    # repetir desde los recientes (sin IA) y deshacer
    pg.click("#abrir-mas"); pg.click("#mas [data-mas=comida]")  # v46: hoja «Agregar»
    pg.locator("#c-recientes [data-rep]", has_text="Pan con palta").first.click()
    expect(pg.locator("#c-kcal")).to_have_text("1.483"); pg.click("#aviso button"); expect(pg.locator("#c-kcal")).to_have_text("1.133")
    # gastos intactos y el Excel con el mismo formato
    pg.click("[data-tab=gasto]"); expect(pg.locator("#g-quedan")).to_have_text("$ 5.500")
    pg.click("#abrir-ajustes")
    expect(pg.locator("#ajustes [name=meta]")).to_have_value("2.000")
    descargas = []; pg.on("download", lambda d: descargas.append(d))
    pg.click("#guardar-icloud"); pg.wait_for_timeout(1500)
    archivos = {d.suggested_filename: Path(d.path()).read_text() for d in descargas}
    lineas = archivos["gastos_app.txt"].strip().split("\n")
    assert len(lineas) == 2 and lineas[0].endswith(";4500;Comida;almuerzo") and re.match(r"^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d;20000;Combustible;$", lineas[1]), lineas
    # definir el objetivo: sin la meta escrita, la automática; el peso queda anotado
    pg.select_option("#ajustes [name=sexo]", "m"); pg.fill("#ajustes [name=edad]", "23"); pg.fill("#ajustes [name=altura]", "162")
    pg.fill("#ajustes [name=peso]", "58,5"); pg.fill("#ajustes [name=meta]", "")
    expect(pg.locator("#meta-calc")).to_contain_text("kcal · P")
    pg.click("#ajustes button[value=ok]")
    pg.click("[data-tab=progreso]"); expect(pg.locator("#p-peso")).to_contain_text("58,5")
    expect(pg.locator("#p-stats")).to_contain_text("Racha")
    pg.screenshot(path=OUT / f"mig-{motor}-2.png", full_page=True)
    pg.reload(); expect(pg.locator("#novedades")).to_be_hidden()  # una sola vez
    nav.close()
errores = [e for e in errores if "status of 4" not in e]
assert not errores, errores
print(f"migración ({motor}): ok")
