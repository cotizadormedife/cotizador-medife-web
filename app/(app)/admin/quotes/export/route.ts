import { NextResponse, type NextRequest } from "next/server";
import { getCurrentProfile } from "@/lib/auth/session";
import { createServiceClient } from "@/lib/supabase/service";
import { logAction } from "@/lib/auditLog";
import { checkRateLimit } from "@/lib/rateLimit";
import { diaAR } from "@/lib/fechas";
import { resolverFiltros } from "@/lib/cotizaciones/filtros";
import { cargarCotizaciones, ExportacionDemasiadoGrande } from "@/lib/cotizaciones/cargar";
import { armarExcel, ordenar } from "@/lib/cotizaciones/exportar";

// RF-129: exporta a Excel el resultado de «Todas las cotizaciones» con los mismos filtros de la pantalla
// (desde, hasta, N° de cotización, usuario, empresa y orden). Mismo alcance que la pantalla: un Admin
// solo exporta las de su propia empresa; el Super Admin, todas.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const LIMITE_MS = 50_000;

const error = (mensaje: string, status: number) => NextResponse.json({ error: mensaje }, { status });

export async function GET(request: NextRequest) {
  const actor = await getCurrentProfile();
  if (!actor || actor.status !== "approved" || actor.disabled_at) return error("Sesión no válida.", 401);
  if (actor.role !== "admin" && actor.role !== "super_admin") return error("No tenés permiso para exportar.", 403);

  // Es una consulta pesada: máximo 10 exportaciones cada 10 minutos por usuario.
  if (!(await checkRateLimit(`export-cotizaciones:${actor.id}`, { max: 10, windowMinutes: 10 }))) {
    return error("Hiciste muchas exportaciones seguidas. Esperá unos minutos y volvé a intentar.", 429);
  }

  const p = request.nextUrl.searchParams;
  const filtros = {
    desde: p.get("desde") || undefined,
    hasta: p.get("hasta") || undefined,
    usuario: p.get("usuario") || undefined,
    empresa: p.get("empresa") || undefined,
    numero: p.get("numero") || undefined,
  };
  const orden = p.get("orden") === "usuario" ? "usuario" : "fecha";

  const supabase = createServiceClient();
  const scoped = actor.role === "admin";
  let idsScoped: string[] = [];
  if (scoped) {
    const { data } = await supabase.from("profiles").select("id").eq("empresa_id", actor.empresa_id);
    idsScoped = (data ?? []).map((u: { id: string }) => u.id);
  }

  try {
    const filtro = await resolverFiltros(supabase, filtros, { scoped, idsScoped });
    const filas = ordenar(await cargarCotizaciones(supabase, filtro, { limiteMs: LIMITE_MS }), orden);

    // Acceso masivo de lectura al padrón (T-A6): queda registrado; si no se puede registrar, no se entrega.
    await logAction({
      actorId: actor.id,
      action: "quotes.export",
      targetType: "quotes",
      meta: { count: filas.length, filtros: { ...filtros, orden } },
    });

    const buffer = await armarExcel(filas);
    const rango = filtros.desde || filtros.hasta ? `${filtros.desde ?? "inicio"}_a_${filtros.hasta ?? "hoy"}` : diaAR(new Date());
    const nombre = `Cotizaciones_Cotizador_Medife_${rango}.xlsx`.replace(/[^A-Za-z0-9_.-]/g, "_");
    return new NextResponse(new Uint8Array(buffer), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="${nombre}"`,
        "Cache-Control": "no-store",
        "X-Cantidad-Cotizaciones": String(filas.length),
      },
    });
  } catch (e) {
    if (e instanceof ExportacionDemasiadoGrande) {
      return error("El resultado es demasiado grande para exportarlo de una vez. Acotá el rango de fechas (Desde / Hasta) y probá de nuevo.", 413);
    }
    console.error("[export cotizaciones]", e);
    return error("No se pudo generar el Excel. Probá de nuevo en un momento.", 500);
  }
}
