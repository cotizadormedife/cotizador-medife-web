import type { DiscountPolicy, Miembro, Procedencia } from "./types";
import { rangoEfectivoPareja } from "./memberKey";

const SUR_EXT_REGIONS = ["Sur", "Patagonia", "Bahía/MDQ"];

export function isRegionOk(policyRegion: string, region: string): boolean {
  return (
    policyRegion === "Nac" ||
    policyRegion === region ||
    (policyRegion === "Interior" && region !== "AMBA") ||
    (policyRegion === "SurExt" && SUR_EXT_REGIONS.includes(region))
  );
}

export function isCategoriaOk(policy: DiscountPolicy, categoria: string): boolean {
  return policy.categoriaScope === null || policy.categoriaScope === categoria;
}

export function isProcedenciaOk(policy: DiscountPolicy, procedencia: Procedencia): boolean {
  const p = policy.procedenciaGate;
  return !p || p === procedencia || p === "GAF" || (p === "comprobable" && procedencia === "comprobable");
}

// La filial se compara sin distinguir mayúsculas ni acentos: las políticas traen el texto del Excel ("CATAMARCA") y
// el formulario, el código de la filial ("Catamarca").
export function isZonaOk(policy: DiscountPolicy, filial: string): boolean {
  if (!policy.zonaFilial) return true;
  const buscada = sinAcentos(filial.trim());
  return policy.zonaFilial.split(",").some((s) => sinAcentos(s.trim()) === buscada);
}

// Filtro base "es relevante para este contexto" — no mira composición del grupo familiar.
export function isPolicyRelevant(
  policy: DiscountPolicy,
  ctx: { region: string; categoria: string; procedencia: Procedencia; filial: string }
): boolean {
  return (
    isRegionOk(policy.region, ctx.region) &&
    isCategoriaOk(policy, ctx.categoria) &&
    isProcedenciaOk(policy, ctx.procedencia) &&
    isZonaOk(policy, ctx.filial)
  );
}

// Cubre los 7 tramos reales de Titular/Esposo (RANGOS_BY_TIPO en memberKey.ts).
// RF-61/RF-62: antes tenía cortes de 5 años (41-45/46-50/51-55/56-60) que no
// coinciden con ningún valor real del formulario ("41-50"/"51-60"), y usaba
// "66-00" en vez de "66+" — por eso un Titular/Esposo solo en esos tramos no
// activaba correctamente los descuentos tácticos con rango de edad en el id.
const RANGO_STARTS: Record<string, number> = {
  "0-25": 0,
  "26-35": 26,
  "36-40": 36,
  "41-50": 41,
  "51-60": 51,
  "61-65": 61,
  "66+": 66,
};
const RANGO_ENDS: Record<string, number> = {
  "0-25": 25,
  "26-35": 35,
  "36-40": 40,
  "41-50": 50,
  "51-60": 60,
  "61-65": 65,
  "66+": 200,
};

// RF-M8: el rango de edad de los descuentos tácticos (Dto Mes/Dto Indie) se
// lee de la "Descripción" del Excel (ej. "Dto Mes 36/40_Bronce"), que el
// importador copia tal cual al slug (dto-mes-36-40-... / dto-indie-18-25-...)
// — se sigue matcheando por slug acá para no duplicar el parseo de rango.
// RF-127: exclusiones por composición del grupo familiar que el Excel escribe en "Comentarios" ("Excluido hijos y
// excluido AMBA 26-35", Opción 4 y Opción 8 de la lista de diciembre). Se leen del texto crudo (fuenteComentario)
// para que valgan también en las listas ya cargadas, sin tocar la base.
function sinAcentos(s: string): string {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

export function exclusionesComposicion(
  policy: Pick<DiscountPolicy, "fuenteComentario">
): { hijos: boolean; amba2635: boolean; monoparental: boolean } {
  const t = sinAcentos(policy.fuenteComentario ?? "");
  return {
    hijos: /\bexcluid[oa]s?\s+(?:a\s+)?(?:los\s+)?hij[oa]s?\b/.test(t),
    amba2635: /\bexcluid[oa]s?\s+(?:a\s+)?amba\s*26\s*[-–a]\s*35\b/.test(t),
    // RF-135: "Excluido monoparentales, mínimo 2 adultos" (Opción 4 y Opción 8 desde la lista de enero 2027).
    monoparental: /\bexcluid[oa]s?\s+(?:a\s+)?(?:los\s+)?(?:grupos?\s+|familias?\s+)?monoparental(?:es)?\b|\bminimo\s+(?:de\s+)?(?:2|dos)\s+adultos\b/.test(t),
  };
}

// RF-136: tope de edad de Titular/Esposo/a. El importador solo lo guarda si la leyenda menciona titular/cónyuge/GF;
// "Aplica solo hasta 60 años" (Opción 4 desde diciembre 2026) se lee del texto, así vale para las listas ya cargadas.
export function topeEdad(policy: Pick<DiscountPolicy, "fuenteComentario" | "edadMaxTitularConyuge">): number | null {
  if (policy.edadMaxTitularConyuge != null) return policy.edadMaxTitularConyuge;
  const m = sinAcentos(policy.fuenteComentario ?? "").match(/\baplica\s+solo\s+(?:gf\s+)?hasta\s+(?:los\s+)?(\d+)\s*anos\b/);
  return m ? parseInt(m[1], 10) : null;
}

// false = la política no se puede usar con este grupo: tiene algún hijo ("excluido hijos") o, en AMBA, un Titular /
// Esposo/a de 26-35 años ("excluido AMBA 26-35"; mismo rango efectivo con el que se cotiza la pareja, RF-91) o no llega
// a 2 adultos ("excluido monoparentales, mínimo 2 adultos"; adultos = Titular y Esposo/a), o un Titular / Esposo/a supera
// el tope de edad de la política (RF-136).
export function cumpleExclusionesComposicion(
  policy: Pick<DiscountPolicy, "fuenteComentario" | "edadMaxTitularConyuge">,
  miembros: Miembro[],
  isAMBA: boolean
): boolean {
  const tope = topeEdad(policy);
  if (
    tope != null &&
    miembros.some(
      (m) => (m.tipo === "Titular" || m.tipo === "Esposo/a") && (RANGO_ENDS[rangoEfectivoPareja(m, miembros)] ?? 0) > tope
    )
  ) {
    return false;
  }
  const ex = exclusionesComposicion(policy);
  if (ex.hijos && miembros.some((m) => m.tipo === "Hijo/a")) return false;
  if (ex.monoparental && miembros.filter((m) => m.tipo === "Titular" || m.tipo === "Esposo/a").length < 2) return false;
  if (
    ex.amba2635 &&
    isAMBA &&
    miembros.some((m) => (m.tipo === "Titular" || m.tipo === "Esposo/a") && rangoEfectivoPareja(m, miembros) === "26-35")
  ) {
    return false;
  }
  return true;
}

export function isPolicyMemberEligible(policy: DiscountPolicy, miembros: Miembro[], isAMBA: boolean): boolean {
  if (!cumpleExclusionesComposicion(policy, miembros, isAMBA)) return false;
  const ageMatch = policy.slug.match(/dto-(?:mes|indie)-(\d+)-(\d+)/);
  if (ageMatch) {
    const minAge = parseInt(ageMatch[1], 10);
    const maxAge = parseInt(ageMatch[2], 10);
    const rangeOk = miembros.some((m) => {
      if (m.tipo !== "Titular" && m.tipo !== "Esposo/a") return false;
      // RF-91: rango efectivo ya considera la pareja Titular/Esposo (el más alto de los dos).
      const r = rangoEfectivoPareja(m, miembros);
      const start = RANGO_STARTS[r] ?? -1;
      const end = RANGO_ENDS[r] ?? -1;
      if (start < 0 || end < 0) return false;
      return end >= minAge && start <= maxAge;
    });
    if (!rangeOk) return false;
  }
  return true;
}

// RF-61/RF-M8: algunas políticas (ej. Opción 6) solo son válidas si otra
// también está seleccionada (leído de "Comentarios" del Excel: "Concatenable
// con la opción 4" → requiereSlugPrefix="opcion-4").
export function isRequisitoCumplido(policy: DiscountPolicy, selectedSlugs: string[]): boolean {
  if (!policy.requiereSlugPrefix) return true;
  return selectedSlugs.some((slug) => slug.startsWith(policy.requiereSlugPrefix!));
}

// RF-101: familias de Opciones estratégicas que no conviven entre sí — el
// Excel no lo expresa en "Comentarios", se identifican por slug (igual que
// RF-60). Opción 1/2/3 van solo con Opción 5; Opción 4 va solo con Opción 6;
// Opción 7 va sola (esa ya la cubre excluyeOtros).
const FAMILIA_OPCION: Record<string, "123-5" | "4-6"> = { "1": "123-5", "2": "123-5", "3": "123-5", "5": "123-5", "4": "4-6", "6": "4-6" };
const OPCIONES_PRINCIPALES_123 = ["1", "2", "3"];

function opcionNum(policy: DiscountPolicy): string | null {
  if (policy.grupo !== "estrategico") return null;
  return policy.slug.match(/^opcion-(\d+)-/)?.[1] ?? null;
}

export function sonOpcionesCompatibles(a: DiscountPolicy, b: DiscountPolicy): boolean {
  const na = opcionNum(a);
  const nb = opcionNum(b);
  if (!na || !nb || na === nb) return true;
  const fa = FAMILIA_OPCION[na];
  const fb = FAMILIA_OPCION[nb];
  if (fa && fb && fa !== fb) return false;
  // RF-60: Opción 1, 2 y 3 son mutuamente excluyentes entre sí.
  if (OPCIONES_PRINCIPALES_123.includes(na) && OPCIONES_PRINCIPALES_123.includes(nb)) return false;
  return true;
}

// RF-101: si llegan Opciones incompatibles juntas (ej. al re-cotizar una
// cotización anterior a esta regla), gana la elegida más recientemente —
// igual que en el formulario, donde tildar una destilda las incompatibles.
// `orden` son los ids en el orden en que se eligieron (selectedPolicyIds).
export function resolverOpcionesCompatibles(policies: DiscountPolicy[], orden: string[]): DiscountPolicy[] {
  const porRecencia = [...policies].sort((a, b) => orden.indexOf(b.id) - orden.indexOf(a.id));
  const kept: DiscountPolicy[] = [];
  for (const p of porRecencia) if (kept.every((k) => sonOpcionesCompatibles(p, k))) kept.push(p);
  return policies.filter((p) => kept.includes(p));
}

// RF-M8: reglas de exclusión leídas de "Comentarios" del Excel —
// excluyeOtros (ej. Opción 7: "No acumulable con otros descuentos") y
// excluyeGrupo (ej. Dto Indie: "No Acumulable con Descuento Estratégico").
export function isExclusionOk(policy: DiscountPolicy, otrosSeleccionados: DiscountPolicy[]): boolean {
  const otrosNoAutomaticos = otrosSeleccionados.filter((p) => p.id !== policy.id && !isAutoPolicy(p));
  if (policy.excluyeOtros && otrosNoAutomaticos.length > 0) return false;
  if (otrosNoAutomaticos.some((p) => p.excluyeGrupo.includes(policy.grupo))) return false;
  if (policy.excluyeGrupo.length > 0 && otrosNoAutomaticos.some((p) => policy.excluyeGrupo.includes(p.grupo))) return false;
  return true;
}

// RF-M10: versión simétrica de isExclusionOk para un par de políticas —
// usada al tildar un checkbox, para destildar en el momento cualquier otra
// ya seleccionada que sea incompatible (en cualquiera de los dos sentidos:
// "a" excluye a "b", o "b" excluye a "a"), en vez de dejar que el motor la
// ignore en silencio al calcular.
export function isCompatible(a: DiscountPolicy, b: DiscountPolicy): boolean {
  if (a.id === b.id) return true;
  if (isAutoPolicy(a) || isAutoPolicy(b)) return true; // las automáticas no compiten con nada
  if (a.excluyeOtros || b.excluyeOtros) return false;
  if (a.excluyeGrupo.includes(b.grupo)) return false;
  if (b.excluyeGrupo.includes(a.grupo)) return false;
  if (!sonOpcionesCompatibles(a, b)) return false;
  return true;
}

// RF-M10: dos descuentos tácticos no pueden convivir para el mismo plan.
// RF-124: ya NO se descarta el de menor magnitud — se muestran todos y quien cotiza elige; si se llegan a elegir dos
// que compiten, queda el último que se eligió (ver resolverTacticosSolapados).
export function magnitudPlan(policy: DiscountPolicy): number {
  let max = 0;
  for (const rule of policy.planRules) {
    if (!rule.aplica) continue;
    const v = Math.abs(rule.valorOverride ?? policy.valorPct);
    if (v > max) max = v;
  }
  return max;
}

// ¿Comparten al menos un plan en el que los dos aplican? Entonces no se pueden acumular.
export function tacticosSolapan(a: DiscountPolicy, b: DiscountPolicy): boolean {
  const planesA = new Set(a.planRules.filter((r) => r.aplica).map((r) => r.planCode));
  return b.planRules.some((r) => r.aplica && planesA.has(r.planCode));
}

// RF-124: de los tácticos que compiten por algún plan queda el elegido más recientemente (igual que en el formulario,
// donde tildar uno destilda los que compiten con él). `orden` son los ids en el orden en que se eligieron
// (selectedPolicyIds). Antes quedaba siempre el de mayor descuento.
export function resolverTacticosSolapados(tacticos: DiscountPolicy[], orden: string[]): DiscountPolicy[] {
  const porRecencia = [...tacticos].sort((a, b) => orden.indexOf(b.id) - orden.indexOf(a.id));
  const kept: DiscountPolicy[] = [];
  for (const p of porRecencia) if (!kept.some((k) => tacticosSolapan(p, k))) kept.push(p);
  return tacticos.filter((p) => kept.includes(p));
}

// RF-125: ids de los tácticos que merecen la marca "Opción más conveniente": los que COMPITEN con otros (comparten
// algún plan) y tienen un descuento estrictamente mayor que todos sus rivales. Sin rivales no se marca (no hay con
// qué comparar) y en un empate tampoco (ninguno es más conveniente que el otro).
export function tacticosMasConvenientes(tacticos: DiscountPolicy[]): Set<string> {
  const ids = new Set<string>();
  for (const p of tacticos) {
    const rivales = tacticos.filter((o) => o.id !== p.id && tacticosSolapan(p, o));
    if (rivales.length > 0 && rivales.every((o) => magnitudPlan(p) > magnitudPlan(o))) ids.add(p.id);
  }
  return ids;
}

// Elegibilidad de un usuario individual seleccionable: excluye las 4 categorías
// "automáticas" (ajuste hijos, segmento joven, descuento filial) — esas
// nunca se muestran como checkbox, se aplican solas.
export function isAutoPolicy(policy: DiscountPolicy): boolean {
  return policy.categoriaEspecial != null;
}

export function selectableDiscountPolicies(
  policies: DiscountPolicy[],
  ctx: { region: string; categoria: string; procedencia: Procedencia; filial: string; miembros: Miembro[] }
): DiscountPolicy[] {
  const isAMBA = ctx.region === "AMBA";
  return policies.filter(
    (p) =>
      !isAutoPolicy(p) &&
      p.tipo !== "recargo" &&
      isPolicyRelevant(p, ctx) &&
      isPolicyMemberEligible(p, ctx.miembros, isAMBA)
  );
}

// ── Elegibilidad de las políticas automáticas (ajuste hijos / segmento joven / filial) ──

export function findAjusteHijosPolicy(
  policies: DiscountPolicy[],
  ctx: { region: string; categoria: string; procedencia: Procedencia; filial: string; miembros: Miembro[] }
): DiscountPolicy | null {
  const hayHijo = ctx.miembros.some((m) => m.tipo === "Hijo/a");
  if (!hayHijo) return null;
  return policies.find((p) => p.categoriaEspecial === "ajuste_hijos" && isPolicyRelevant(p, ctx)) ?? null;
}

export function findSegmentoJovenPolicies(
  policies: DiscountPolicy[],
  ctx: { region: string; categoria: string; procedencia: Procedencia; filial: string; miembros: Miembro[] }
): { h25: DiscountPolicy | null; h29: DiscountPolicy | null } {
  const isAMBA = ctx.region === "AMBA";
  const hayEsposo = ctx.miembros.some((m) => m.tipo === "Esposo/a");
  const hayHijo = ctx.miembros.some((m) => m.tipo === "Hijo/a");
  const sinFamiliaAMBA = isAMBA && !hayEsposo && !hayHijo;

  const hayTitJoven25 = ctx.miembros.some((m) => m.tipo === "Titular" && rangoEfectivoPareja(m, ctx.miembros) === "0-25");
  const espososInterior = !isAMBA ? ctx.miembros.filter((m) => m.tipo === "Esposo/a") : [];
  const hayEspJoven25 = !isAMBA && espososInterior.length > 0 && espososInterior.every((m) => rangoEfectivoPareja(m, ctx.miembros) === "0-25");
  const hayTitJoven29 = isAMBA && sinFamiliaAMBA && ctx.miembros.some((m) => m.tipo === "Titular" && rangoEfectivoPareja(m, ctx.miembros) === "26-35");

  const interiorConEsposo = !isAMBA && espososInterior.length > 0;
  const segJovenEligible =
    (isAMBA && sinFamiliaAMBA && hayTitJoven25) || (!isAMBA && hayTitJoven25 && (!interiorConEsposo || hayEspJoven25));

  const h25 = segJovenEligible
    ? policies.find((p) => p.categoriaEspecial === "segmento_joven_h25" && isPolicyRelevant(p, ctx)) ?? null
    : null;
  const h29 = hayTitJoven29
    ? policies.find((p) => p.categoriaEspecial === "segmento_joven_h29" && isPolicyRelevant(p, ctx)) ?? null
    : null;

  return { h25, h29 };
}

export function findDescuentoFilialPolicy(
  policies: DiscountPolicy[],
  ctx: { region: string; categoria: string; procedencia: Procedencia; filial: string }
): DiscountPolicy | null {
  return policies.find((p) => p.categoriaEspecial === "descuento_filial" && isPolicyRelevant(p, ctx)) ?? null;
}
