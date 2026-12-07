// RF-129: filtros de «Todas las cotizaciones», compartidos por la pantalla y por la exportación a
// Excel, para que las dos vean exactamente lo mismo (incluida la restricción por empresa del Admin).
import { inicioDiaAR, inicioDiaSiguienteAR } from "../fechas";

export type FiltrosCotizaciones = {
  desde?: string;
  hasta?: string;
  usuario?: string;
  empresa?: string;
  numero?: string;
};

export type FiltroResuelto = {
  desdeAR: string | null;
  hastaAR: string | null; // exclusivo: inicio del día siguiente al «hasta»
  usuario?: string;
  numero?: number;
  creadores: string[] | null; // null = sin restricción por usuarios
};

const SIN_USUARIOS = ["00000000-0000-0000-0000-000000000000"];

// scoped = Admin (RF-31 / RF-119): solo ve las cotizaciones de su propia empresa (idsScoped = sus usuarios).
// Super Admin: puede acotar por empresa (RF-53).
export async function resolverFiltros(
  supabase: any,
  f: FiltrosCotizaciones,
  opts: { scoped: boolean; idsScoped: string[] }
): Promise<FiltroResuelto> {
  let creadores: string[] | null = null;
  if (opts.scoped) {
    creadores = opts.idsScoped;
  } else if (f.empresa) {
    const filas = (await supabase.from("profiles").select("id").eq("empresa_id", f.empresa)).data ?? [];
    creadores = filas.map((u: { id: string }) => u.id);
  }
  if (creadores && creadores.length === 0) creadores = SIN_USUARIOS;
  return {
    // RF-104: los filtros son días de Argentina — «hasta» incluye el día completo.
    desdeAR: inicioDiaAR(f.desde),
    hastaAR: inicioDiaSiguienteAR(f.hasta),
    usuario: f.usuario || undefined,
    numero: f.numero && /^\d+$/.test(f.numero) ? Number(f.numero) : undefined,
    creadores,
  };
}

export function aplicarFiltro<Q extends { gte: any; lt: any; eq: any; in: any }>(query: Q, r: FiltroResuelto): Q {
  let q: any = query;
  if (r.desdeAR) q = q.gte("created_at", r.desdeAR);
  if (r.hastaAR) q = q.lt("created_at", r.hastaAR);
  if (r.usuario) q = q.eq("created_by", r.usuario);
  if (r.numero !== undefined) q = q.eq("quote_number", r.numero);
  if (r.creadores) q = q.in("created_by", r.creadores);
  return q;
}
