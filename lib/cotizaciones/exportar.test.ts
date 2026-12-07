import { describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import { agruparClientes, aFila, armarExcel, descuentosTexto, nombreCompleto, ordenar, type CotizacionCruda, type FilaCotizacion } from "./exportar";
import { aplicarFiltro, resolverFiltros } from "./filtros";

const cruda = (o: Partial<CotizacionCruda> = {}): CotizacionCruda => ({
  id: "q1",
  quote_number: 106631,
  created_at: "2026-12-01T02:59:30.527+00:00",
  vendedor_nombre: "Luciano Fridico",
  asociado_nombre: "Luciano ",
  region_code: "AMBA",
  categoria: "Obl",
  created_by: "u1",
  price_list_version_id: "v1",
  miembros: [{ tipo: "Titular", rango: "36-40" }],
  seleccion: ["p1", "p2"],
  politicas: [
    { id: "p1", nombre: "Opción 1 - Promo Verano", valorPct: -0.45 },
    { id: "p2", nombre: "Dto Mes 36/60_Bronce", valorPct: -0.05 },
    { id: "p3", nombre: "No elegido", valorPct: -0.1 },
  ],
  ...o,
});
const perfiles = new Map([["u1", { nombre: "Luciano", apellido: "Fridico" }]]);
const versiones = new Map([["v1", { vigencia_anio: 2026, vigencia_mes: 12, version_num: 3 }]]);

describe("aFila", () => {
  it("arma las mismas columnas que el historial y el informe de noviembre", () => {
    const f = aFila(cruda(), perfiles, versiones);
    expect(f).toMatchObject({
      numero: 106631,
      vendedor: "Luciano Fridico",
      usuario: "Luciano Fridico",
      cliente: "Luciano ",
      region: "AMBA",
      categoria: "Obligatorio",
      grupo: "Titular (36-40)",
      descuentos: "Opción 1 - Promo Verano: -45% | Dto Mes 36/60_Bronce: -5%",
      lista: "Diciembre 2026 Ver.3",
    });
    expect(f.creada).toBe(new Date("2026-12-01T02:59:30.527Z").getTime());
  });

  it("Vol → Voluntario; sin descuentos, sin usuario ni lista → guiones", () => {
    const f = aFila(cruda({ categoria: "Vol", seleccion: [], created_by: "otro", price_list_version_id: null }), perfiles, versiones);
    expect(f.categoria).toBe("Voluntario");
    expect(f.descuentos).toBe("—");
    expect(f.usuario).toBe("—");
    expect(f.lista).toBe("—");
  });

  it("tolera datos faltantes o mal formados", () => {
    expect(descuentosTexto(null, null)).toBe("—");
    expect(descuentosTexto("x", { a: 1 })).toBe("—");
    expect(aFila(cruda({ miembros: null }), perfiles, versiones).grupo).toBe("—");
    expect(nombreCompleto({ nombre: null, apellido: "Pérez" })).toBe("Pérez");
  });
});

const fila = (o: Partial<FilaCotizacion>): FilaCotizacion => ({ ...aFila(cruda(), perfiles, versiones), ...o });

describe("ordenar", () => {
  const a = fila({ numero: 1, creada: 1000, usuarioId: "b" });
  const b = fila({ numero: 2, creada: 3000, usuarioId: "a" });
  const c = fila({ numero: 3, creada: 2000, usuarioId: "b" });
  it("por fecha: la más nueva primero", () => {
    expect(ordenar([a, b, c], "fecha").map((f) => f.numero)).toEqual([2, 3, 1]);
  });
  it("por usuario: agrupado por usuario y, dentro, la más nueva primero", () => {
    const d = fila({ numero: 4, creada: 500, usuarioId: "a" });
    expect(ordenar([a, b, c, d], "usuario").map((f) => f.numero)).toEqual([2, 4, 3, 1]);
  });
});

describe("agruparClientes", () => {
  it("junta mayúsculas y espacios, cuenta variantes y no distingue el orden de los descuentos", () => {
    const r = agruparClientes([
      fila({ cliente: "Juan", descuentos: "A: -5% | B: -10%" }),
      fila({ cliente: "juan  ", descuentos: "B: -10% | A: -5%" }),
      fila({ cliente: "JUAN", descuentos: "—" }),
      fila({ cliente: "Ana" }),
    ]);
    expect(r[0]).toEqual({ cliente: "Juan", cantidad: 3, variantes: 2 });
    expect(r[1]).toEqual({ cliente: "Ana", cantidad: 1, variantes: 1 });
  });
});

describe("armarExcel", () => {
  it("genera las dos hojas, con la hora de Argentina y el usuario", async () => {
    const buf = await armarExcel([fila({}), fila({ numero: 5, cliente: "Ana" })]);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as unknown as ArrayBuffer);
    expect(wb.worksheets.map((w) => w.name)).toEqual(["Cotizaciones", "cliente unico"]);
    const ws = wb.getWorksheet("Cotizaciones")!;
    expect((ws.getRow(1).values as unknown[]).slice(1)).toEqual([
      "Cotización", "Fecha y hora", "Vendedor", "Usuario (nombre y apellido)", "Cliente", "Región", "Categoría", "Grupo familiar", "% Descuento", "Lista de precios",
    ]);
    expect(ws.rowCount).toBe(3);
    expect(ws.getRow(2).getCell(1).value).toBe(106631);
    // 02:59:30 UTC del 01/12 = 23:59:30 del 30/11 en Argentina; la celda guarda esa hora "tal cual".
    expect((ws.getRow(2).getCell(2).value as Date).toISOString()).toBe("2026-11-30T23:59:30.527Z");
    expect(wb.getWorksheet("cliente unico")!.rowCount).toBe(3);
  });
});

// Constructor de consulta de mentira que anota las llamadas.
const consulta = () => {
  const llamadas: unknown[][] = [];
  const q: any = new Proxy({}, { get: (_t, m: string) => (...a: unknown[]) => (llamadas.push([m, ...a]), q) });
  return { q, llamadas };
};

describe("filtros compartidos", () => {
  it("Admin: solo su empresa, aunque pida otra", async () => {
    const r = await resolverFiltros({}, { empresa: "otra" }, { scoped: true, idsScoped: ["u1", "u2"] });
    expect(r.creadores).toEqual(["u1", "u2"]);
  });
  it("Admin sin usuarios: no ve nada (nunca 'todo')", async () => {
    const r = await resolverFiltros({}, {}, { scoped: true, idsScoped: [] });
    expect(r.creadores).toEqual(["00000000-0000-0000-0000-000000000000"]);
  });
  it("Super Admin sin empresa: sin restricción", async () => {
    const r = await resolverFiltros({}, {}, { scoped: false, idsScoped: [] });
    expect(r.creadores).toBeNull();
  });
  it("aplica desde/hasta como días de Argentina, usuario y número", async () => {
    const r = await resolverFiltros({}, { desde: "2026-11-01", hasta: "2026-11-30", usuario: "u9", numero: "123" }, { scoped: false, idsScoped: [] });
    const { q, llamadas } = consulta();
    aplicarFiltro(q, r);
    expect(llamadas).toEqual([
      ["gte", "created_at", "2026-11-01T00:00:00-03:00"],
      ["lt", "created_at", "2026-12-01T00:00:00-03:00"],
      ["eq", "created_by", "u9"],
      ["eq", "quote_number", 123],
    ]);
  });
  it("un N° de cotización que no es número se ignora", async () => {
    const r = await resolverFiltros({}, { numero: "12abc" }, { scoped: false, idsScoped: [] });
    expect(r.numero).toBeUndefined();
  });
});
