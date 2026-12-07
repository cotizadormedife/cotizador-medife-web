// RF-129: armado del Excel de «Todas las cotizaciones» (Dashboard estadístico).
// Mismo diseño del informe que se preparó a mano en noviembre: hoja «Cotizaciones» (una fila por
// cotización, de la más nueva a la más vieja salvo que se ordene por usuario) y hoja «cliente unico»
// (una fila por cliente con la cantidad de cotizaciones y de variantes distintas).
import { PassThrough } from "node:stream";
import ExcelJS from "exceljs";
import { appliedDiscounts, fmtDiscountPct, summarizeMiembros } from "../pricing/summary";
import { formatVigencia } from "../pricing/vigencia";

// Lo que se trae de la base por cotización (sin el resultado completo: solo lo que el informe necesita).
export type CotizacionCruda = {
  id: string;
  quote_number: number | string;
  created_at: string;
  vendedor_nombre: string | null;
  asociado_nombre: string | null;
  region_code: string | null;
  categoria: string | null;
  created_by: string | null;
  price_list_version_id: string | null;
  miembros: unknown;
  seleccion: unknown;
  politicas: unknown;
};

export type PerfilNombre = { nombre: string | null; apellido: string | null };
export type VersionLista = { vigencia_anio: number; vigencia_mes: number; version_num: number | null };

export type FilaCotizacion = {
  numero: number;
  creada: number; // instante (ms, UTC)
  vendedor: string;
  usuarioId: string;
  usuario: string;
  cliente: string;
  region: string;
  categoria: string;
  grupo: string;
  descuentos: string;
  lista: string;
};

export function nombreCompleto(p: PerfilNombre | undefined): string {
  const t = `${p?.nombre ?? ""} ${p?.apellido ?? ""}`.trim();
  return t || "—";
}

export function descuentosTexto(seleccion: unknown, politicas: unknown): string {
  const lista = appliedDiscounts(
    { selectedPolicyIds: Array.isArray(seleccion) ? seleccion : [] },
    { activePolicies: Array.isArray(politicas) ? politicas : [] }
  );
  if (lista.length === 0) return "—";
  return lista.map((d) => `${d.nombre}${d.valorPct != null ? `: ${fmtDiscountPct(d.valorPct)}` : ""}`).join(" | ");
}

export function aFila(
  q: CotizacionCruda,
  perfiles: Map<string, PerfilNombre>,
  versiones: Map<string, VersionLista>
): FilaCotizacion {
  const v = q.price_list_version_id ? versiones.get(q.price_list_version_id) : undefined;
  return {
    numero: Number(q.quote_number),
    creada: new Date(q.created_at).getTime(),
    vendedor: q.vendedor_nombre ?? "",
    usuarioId: q.created_by ?? "",
    usuario: nombreCompleto(q.created_by ? perfiles.get(q.created_by) : undefined),
    cliente: q.asociado_nombre ?? "",
    region: q.region_code ?? "",
    categoria: q.categoria === "Vol" ? "Voluntario" : "Obligatorio",
    grupo: summarizeMiembros(Array.isArray(q.miembros) ? (q.miembros as never[]) : []),
    descuentos: descuentosTexto(q.seleccion, q.politicas),
    lista: v ? formatVigencia({ anio: v.vigencia_anio, mes: v.vigencia_mes }, v.version_num ?? undefined) : "—",
  };
}

// "fecha" (por defecto): más nueva primero. "usuario": igual que la pantalla (agrupado por el id del
// usuario que cargó la cotización) y, dentro de cada uno, de la más nueva a la más vieja.
export function ordenar(filas: FilaCotizacion[], orden: "fecha" | "usuario"): FilaCotizacion[] {
  const porFecha = (a: FilaCotizacion, b: FilaCotizacion) => b.creada - a.creada || b.numero - a.numero;
  return [...filas].sort(
    orden === "usuario"
      ? (a, b) => (a.usuarioId < b.usuarioId ? -1 : a.usuarioId > b.usuarioId ? 1 : porFecha(a, b))
      : porFecha
  );
}

// Mismo cliente aunque cambien mayúsculas/minúsculas o sobren espacios.
const claveCliente = (s: string) => s.trim().replace(/\s+/g, " ").toLocaleLowerCase("es");

export type ClienteUnico = { cliente: string; cantidad: number; variantes: number };

// Por cliente: cuántas cotizaciones tiene y cuántas combinaciones distintas de categoría / grupo
// familiar / descuentos (el orden de los descuentos no cuenta). Se muestra la grafía más usada.
export function agruparClientes(filas: FilaCotizacion[]): ClienteUnico[] {
  const mapa = new Map<string, { nombres: Map<string, number>; cantidad: number; variantes: Set<string> }>();
  for (const f of filas) {
    const k = claveCliente(f.cliente);
    let c = mapa.get(k);
    if (!c) mapa.set(k, (c = { nombres: new Map(), cantidad: 0, variantes: new Set() }));
    const nombre = f.cliente.trim();
    c.nombres.set(nombre, (c.nombres.get(nombre) ?? 0) + 1);
    c.cantidad++;
    c.variantes.add([f.categoria, f.grupo, f.descuentos.split(" | ").sort().join(" | ")].join("¦"));
  }
  const lista = [...mapa.values()].map((c) => ({
    cliente: [...c.nombres.entries()].sort((a, b) => b[1] - a[1])[0][0],
    cantidad: c.cantidad,
    variantes: c.variantes.size,
  }));
  return lista.sort((a, b) => b.cantidad - a.cantidad || a.cliente.localeCompare(b.cliente, "es"));
}

const AR_MS = 3 * 3600 * 1000; // Argentina = UTC-3 fijo: la celda guarda la hora de Argentina

export async function armarExcel(filas: FilaCotizacion[]): Promise<Buffer> {
  const salida = new PassThrough();
  const partes: Buffer[] = [];
  salida.on("data", (d: Buffer) => partes.push(d));
  const terminado = new Promise<void>((ok, mal) => {
    salida.on("end", ok);
    salida.on("error", mal);
  });

  const wb = new ExcelJS.stream.xlsx.WorkbookWriter({ stream: salida, useStyles: true });

  const ws = wb.addWorksheet("Cotizaciones", { views: [{ state: "frozen", ySplit: 1 }] });
  ws.columns = [
    { header: "Cotización", key: "n", width: 12 },
    { header: "Fecha y hora", key: "f", width: 19, style: { numFmt: "dd/mm/yyyy hh:mm:ss" } },
    { header: "Vendedor", key: "v", width: 28 },
    { header: "Usuario (nombre y apellido)", key: "u", width: 30 },
    { header: "Cliente", key: "c", width: 30 },
    { header: "Región", key: "r", width: 9 },
    { header: "Categoría", key: "k", width: 13 },
    { header: "Grupo familiar", key: "g", width: 34 },
    { header: "% Descuento", key: "d", width: 48 },
    { header: "Lista de precios", key: "l", width: 24 },
  ];
  ws.autoFilter = { from: "A1", to: "J1" };
  ws.getRow(1).font = { bold: true };
  ws.getRow(1).commit();
  for (const f of filas) {
    ws.addRow({
      n: f.numero,
      f: new Date(f.creada - AR_MS),
      v: f.vendedor,
      u: f.usuario,
      c: f.cliente,
      r: f.region,
      k: f.categoria,
      g: f.grupo,
      d: f.descuentos,
      l: f.lista,
    }).commit();
  }
  ws.commit();

  const wc = wb.addWorksheet("cliente unico", { views: [{ state: "frozen", ySplit: 1 }] });
  wc.columns = [
    { header: "Cliente", key: "n", width: 38 },
    { header: "Cantidad de cotizaciones", key: "c", width: 26 },
    { header: "Variantes distintas (categoría / grupo familiar / % descuento)", key: "v", width: 58 },
  ];
  wc.autoFilter = { from: "A1", to: "C1" };
  wc.getRow(1).font = { bold: true };
  wc.getRow(1).alignment = { wrapText: true, vertical: "middle" };
  wc.getRow(1).commit();
  for (const c of agruparClientes(filas)) wc.addRow({ n: c.cliente, c: c.cantidad, v: c.variantes }).commit();
  wc.commit();

  await wb.commit();
  await terminado;
  return Buffer.concat(partes);
}
