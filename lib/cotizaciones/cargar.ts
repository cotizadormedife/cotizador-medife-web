// RF-129: trae de la base las cotizaciones de un filtro para exportarlas a Excel.
// Se trae por días (en paralelo, de a pocos) y, dentro de cada día, de a 1000 por número de cotización
// (único e indexado), para no cargar la base ni pasar el límite de tiempo con meses de mucho movimiento.
import { diaAR, inicioDiaAR, inicioDiaSiguienteAR } from "../fechas";
import { aplicarFiltro, type FiltroResuelto } from "./filtros";
import { aFila, type CotizacionCruda, type FilaCotizacion, type PerfilNombre, type VersionLista } from "./exportar";

const TANDA = 1000; // tope de filas por consulta de la API de Supabase
export const MAX_FILAS_EXPORTACION = 200_000;
const PARALELO = 4;

// Solo lo que el informe necesita; el resto del resultado (decenas de KB por cotización) no se trae.
const COLUMNAS =
  "id, quote_number, created_at, vendedor_nombre, asociado_nombre, region_code, categoria, created_by, price_list_version_id, " +
  "miembros:input->miembros, seleccion:input->selectedPolicyIds, politicas:output->activePolicies";

export class ExportacionDemasiadoGrande extends Error {}

async function todos<T>(supabase: any, tabla: string, columnas: string): Promise<T[]> {
  const out: T[] = [];
  for (let desde = 0; ; desde += TANDA) {
    const { data, error } = await supabase.from(tabla).select(columnas).range(desde, desde + TANDA - 1);
    if (error) throw new Error(error.message);
    out.push(...((data ?? []) as T[]));
    if (!data || data.length < TANDA) break;
  }
  return out;
}

async function extremo(supabase: any, f: FiltroResuelto, asc: boolean): Promise<string | null> {
  const { data, error } = await aplicarFiltro(supabase.from("quotes").select("created_at"), f)
    .order("created_at", { ascending: asc })
    .limit(1);
  if (error) throw new Error(error.message);
  return data?.[0]?.created_at ?? null;
}

function diasEntre(desde: string, hasta: string): string[] {
  const dias: string[] = [];
  const fin = Date.UTC(+hasta.slice(0, 4), +hasta.slice(5, 7) - 1, +hasta.slice(8, 10));
  for (let t = Date.UTC(+desde.slice(0, 4), +desde.slice(5, 7) - 1, +desde.slice(8, 10)); t <= fin; t += 86_400_000) {
    dias.push(new Date(t).toISOString().slice(0, 10));
  }
  return dias;
}

export async function cargarCotizaciones(
  supabase: any,
  filtro: FiltroResuelto,
  opts: { limiteMs: number }
): Promise<FilaCotizacion[]> {
  const limite = Date.now() + opts.limiteMs;
  const demasiado = () => new ExportacionDemasiadoGrande("El resultado es demasiado grande para exportarlo de una vez.");

  const [perfilesRaw, versionesRaw, primera, ultima] = await Promise.all([
    todos<{ id: string; nombre: string | null; apellido: string | null }>(supabase, "profiles", "id, nombre, apellido"),
    todos<VersionLista & { id: string }>(supabase, "price_list_versions", "id, vigencia_anio, vigencia_mes, version_num"),
    extremo(supabase, filtro, true),
    extremo(supabase, filtro, false),
  ]);
  if (!primera || !ultima) return [];

  const perfiles = new Map<string, PerfilNombre>(perfilesRaw.map((p) => [p.id, p]));
  const versiones = new Map<string, VersionLista>(versionesRaw.map((v) => [v.id, v]));

  const filas: FilaCotizacion[] = [];
  const dias = diasEntre(diaAR(primera), diaAR(ultima));

  async function cargarDia(dia: string) {
    const ini = inicioDiaAR(dia)!;
    const fin = inicioDiaSiguienteAR(dia)!;
    let ultimoNumero: number | null = null;
    for (;;) {
      if (Date.now() > limite) throw demasiado();
      let q = aplicarFiltro(supabase.from("quotes").select(COLUMNAS), filtro).gte("created_at", ini).lt("created_at", fin);
      if (ultimoNumero !== null) q = q.lt("quote_number", ultimoNumero);
      const { data, error } = await q.order("quote_number", { ascending: false }).limit(TANDA);
      if (error) throw new Error(error.message);
      const lote = (data ?? []) as CotizacionCruda[];
      for (const c of lote) filas.push(aFila(c, perfiles, versiones));
      if (filas.length > MAX_FILAS_EXPORTACION) throw demasiado();
      if (lote.length < TANDA) break;
      ultimoNumero = Number(lote[lote.length - 1].quote_number);
    }
  }

  let siguiente = 0;
  await Promise.all(
    Array.from({ length: Math.min(PARALELO, dias.length) }, async () => {
      while (siguiente < dias.length) await cargarDia(dias[siguiente++]);
    })
  );
  return filas;
}
