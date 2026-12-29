import { describe, expect, it } from "vitest";
import { cumpleExclusionesComposicion, isCompatible, isPolicyMemberEligible, isZonaOk, resolverTacticosSolapados, tacticosMasConvenientes, tacticosSolapan } from "./policyEligibility";
import type { DiscountPolicy, Miembro } from "./types";
import { PLANES } from "./types";

function policy(overrides: Partial<DiscountPolicy> & Pick<DiscountPolicy, "id">): DiscountPolicy {
  return {
    slug: overrides.id,
    nombre: overrides.id,
    tipo: "dto",
    grupo: "estrategico",
    categoriaEspecial: null,
    region: "Nac",
    categoriaScope: null,
    procedenciaGate: "",
    zonaFilial: null,
    valorPct: -0.1,
    permanente: false,
    plazoMeses: null,
    concatenable: false,
    requiereSlugPrefix: null,
    excluyeOtros: false,
    excluyeGrupo: [],
    edadMaxTitularConyuge: null,
    detalle: null,
    fuenteComentario: null,
    planRules: PLANES.map((planCode) => ({ planCode, aplica: true, valorOverride: null })),
    schedule: [],
    ...overrides,
  };
}

function soloPlan(planCode: string, valorPct: number) {
  return PLANES.map((p) => ({ planCode: p, aplica: p === planCode, valorOverride: null }));
}

describe("isCompatible", () => {
  it("RF-M10 regla 1/4: una política con excluyeOtros no convive con ninguna otra (en cualquier sentido)", () => {
    const opcion7 = policy({ id: "opcion-7", excluyeOtros: true });
    const opcion1 = policy({ id: "opcion-1" });
    expect(isCompatible(opcion7, opcion1)).toBe(false);
    expect(isCompatible(opcion1, opcion7)).toBe(false); // simétrico
  });

  it("excluyeGrupo bloquea solo al grupo indicado, en ambos sentidos", () => {
    const dtoIndie = policy({ id: "dto-indie-18-25", grupo: "tactico", excluyeGrupo: ["estrategico"] });
    const opcion1 = policy({ id: "opcion-1", grupo: "estrategico" });
    const otroTactico = policy({ id: "dto-mes-x", grupo: "tactico" });
    expect(isCompatible(dtoIndie, opcion1)).toBe(false);
    expect(isCompatible(opcion1, dtoIndie)).toBe(false);
    expect(isCompatible(dtoIndie, otroTactico)).toBe(true);
  });

  it("las políticas automáticas nunca se consideran incompatibles con nada", () => {
    const ajusteHijos = policy({ id: "ajuste-lista-hijos", categoriaEspecial: "ajuste_hijos" });
    const opcion7 = policy({ id: "opcion-7", excluyeOtros: true });
    expect(isCompatible(ajusteHijos, opcion7)).toBe(true);
  });

  it("por default (sin reglas) dos políticas son compatibles", () => {
    const a = policy({ id: "a" });
    const b = policy({ id: "b" });
    expect(isCompatible(a, b)).toBe(true);
  });

  it("RF-101: Opción 1/2/3 van solo con Opción 5, Opción 4 solo con Opción 6", () => {
    const op = (n: number) => policy({ id: `opcion-${n}-Obl` });
    expect(isCompatible(op(4), op(6))).toBe(true);
    expect(isCompatible(op(3), op(5))).toBe(true);
    for (const n of [1, 2, 3, 5]) {
      expect(isCompatible(op(n), op(4))).toBe(false);
      expect(isCompatible(op(6), op(n))).toBe(false);
    }
    expect(isCompatible(op(1), op(3))).toBe(false); // RF-60
  });

  it("RF-101: las Opciones siguen siendo compatibles con descuentos tácticos y GAF", () => {
    const opcion4 = policy({ id: "opcion-4-Obl" });
    expect(isCompatible(opcion4, policy({ id: "dto-mes-plata", grupo: "tactico" }))).toBe(true);
    expect(isCompatible(opcion4, policy({ id: "ucc-norte", grupo: "gaf", tipo: "ucc" }))).toBe(true);
  });
});

describe("isPolicyMemberEligible", () => {
  it("RF-91: un descuento táctico por rango de edad deja de aplicar si la pareja Titular/Esposo es de rango mayor", () => {
    // Política con rango en el slug (patrón real "dto-mes-NN-MM"), banda 26-35.
    const p = policy({ id: "dto-mes-26-35-plata", grupo: "tactico" });
    const titular: Miembro = { tipo: "Titular", rango: "26-35" }; // dentro de la banda por sí solo
    const esposo: Miembro = { tipo: "Esposo/a", rango: "66+" }; // mucho mayor
    // Antes de RF-91 esto daba elegible (el titular calificaba por su cuenta).
    // Con el pedido de Diego, ambos pasan a considerarse "66+" — ya ninguno
    // cae en la banda 26-35, así que el descuento deja de aplicar.
    expect(isPolicyMemberEligible(p, [titular, esposo], true)).toBe(false);
  });

  it("un Titular sin Esposo/a sigue evaluándose por su propio rango", () => {
    const p = policy({ id: "dto-mes-26-35-plata", grupo: "tactico" });
    const titular: Miembro = { tipo: "Titular", rango: "26-35" };
    expect(isPolicyMemberEligible(p, [titular], true)).toBe(true);
  });
});

describe("resolverTacticosSolapados (RF-124)", () => {
  const debil = policy({ id: "dto-plata-15", grupo: "tactico", valorPct: -0.15, planRules: soloPlan("PLATA", -0.15) });
  const fuerte = policy({ id: "dto-plata-20", grupo: "tactico", valorPct: -0.2, planRules: soloPlan("PLATA", -0.2) });

  it("dos tácticos que compiten por el mismo plan: queda el ÚLTIMO elegido, aunque sea el menor", () => {
    expect(resolverTacticosSolapados([debil, fuerte], ["dto-plata-20", "dto-plata-15"]).map((p) => p.id)).toEqual(["dto-plata-15"]);
    expect(resolverTacticosSolapados([debil, fuerte], ["dto-plata-15", "dto-plata-20"]).map((p) => p.id)).toEqual(["dto-plata-20"]);
  });
  it("un táctico solo se aplica aunque exista otro mayor disponible", () => {
    expect(resolverTacticosSolapados([debil], ["dto-plata-15"]).map((p) => p.id)).toEqual(["dto-plata-15"]);
  });
  it("tácticos que no comparten ningún plan conviven los dos", () => {
    const oro = policy({ id: "dto-oro", grupo: "tactico", valorPct: -0.2, planRules: soloPlan("ORO", -0.2) });
    expect(resolverTacticosSolapados([debil, oro], ["dto-plata-15", "dto-oro"]).map((p) => p.id).sort()).toEqual(["dto-oro", "dto-plata-15"]);
  });
  it("tacticosSolapan: solo cuenta los planes en los que AMBOS aplican", () => {
    const oro = policy({ id: "dto-oro", grupo: "tactico", planRules: soloPlan("ORO", -0.2) });
    expect(tacticosSolapan(debil, fuerte)).toBe(true);
    expect(tacticosSolapan(debil, oro)).toBe(false);
  });
});

describe("tacticosMasConvenientes (RF-125)", () => {
  const t = (id: string, valor: number, planes: string[]) =>
    policy({ id, grupo: "tactico", valorPct: valor, planRules: PLANES.map((p) => ({ planCode: p, aplica: planes.includes(p), valorOverride: null })) });

  it("entre dos que compiten se marca el mayor", () => {
    const mayor = t("mayor", -0.3, ["PLATA", "ORO"]);
    const menor = t("menor", -0.2, ["ORO"]);
    expect([...tacticosMasConvenientes([menor, mayor])]).toEqual(["mayor"]);
  });
  it("sin rivales no se marca (no hay con qué comparar)", () => {
    expect(tacticosMasConvenientes([t("solo", -0.3, ["PLATA"]), t("otro", -0.1, ["ORO"])]).size).toBe(0);
  });
  it("en un empate no se marca ninguno", () => {
    expect(tacticosMasConvenientes([t("a", -0.2, ["PLATA"]), t("b", -0.2, ["PLATA"])]).size).toBe(0);
  });
  it("con varios rivales se marca solo el que supera a todos", () => {
    const mayor = t("mayor", -0.3, ["PLATA", "ORO", "PLATINUM"]);
    const medio = t("medio", -0.2, ["ORO", "PLATINUM"]);
    const chico = t("chico", -0.15, ["PLATA"]);
    expect([...tacticosMasConvenientes([chico, medio, mayor])]).toEqual(["mayor"]);
  });
});

describe("RF-127: excluido hijos / excluido AMBA 26-35", () => {
  const op4 = policy({ id: "o4", slug: "opcion-4-Obl", fuenteComentario: "Aplica solo hasta 60 años. Excluido hijos y excluido AMBA 26-35. No acumulable con otros descuentos estartegicos." });
  const op8 = policy({ id: "o8", slug: "opcion-8-x-Vol", fuenteComentario: "No acumulable con otros descuentos estrategicos, excluido hijos y excluido AMBA 26-35" });
  const sinTexto = policy({ id: "o1", slug: "opcion-1-Obl", fuenteComentario: "Acumulable con opciones 1,2 y 3" });
  const titular = (rango: string): Miembro => ({ tipo: "Titular", rango });
  const hijo: Miembro = { tipo: "Hijo/a", rango: "Hijo 1" };

  it("con un hijo en el grupo, no se puede usar (en cualquier región)", () => {
    for (const p of [op4, op8]) {
      expect(cumpleExclusionesComposicion(p, [titular("36-40"), hijo], false)).toBe(false);
      expect(isPolicyMemberEligible(p, [titular("36-40"), hijo], true)).toBe(false);
    }
  });
  it("sin hijos y sin nadie de 26-35 en AMBA, sí se puede usar", () => {
    expect(isPolicyMemberEligible(op4, [titular("36-40")], true)).toBe(true);
    expect(isPolicyMemberEligible(op4, [titular("36-40"), { tipo: "Esposo/a", rango: "36-40" }], true)).toBe(true);
  });
  it("Titular de 26-35 en AMBA: excluido; fuera de AMBA no", () => {
    expect(isPolicyMemberEligible(op4, [titular("26-35")], true)).toBe(false);
    expect(isPolicyMemberEligible(op4, [titular("26-35")], false)).toBe(true);
  });
  it("Esposo/a de 26-35 en AMBA también excluye; pero si la pareja se cotiza en un rango más alto (RF-91) no", () => {
    expect(isPolicyMemberEligible(op4, [titular("26-35"), { tipo: "Esposo/a", rango: "26-35" }], true)).toBe(false);
    expect(isPolicyMemberEligible(op4, [titular("26-35"), { tipo: "Esposo/a", rango: "36-40" }], true)).toBe(true);
  });
  it("una opción sin esa leyenda no se ve afectada", () => {
    expect(isPolicyMemberEligible(sinTexto, [titular("26-35"), hijo], true)).toBe(true);
  });
});

describe("RF-135: excluido monoparentales, mínimo 2 adultos (lista de enero 2027)", () => {
  const op4 = policy({ id: "o4", slug: "opcion-4-Obl", fuenteComentario: "Aplica solo hasta 60 años. Excluido monoparentales, mínimo 2 adultos. No acumulable con otros descuentos estartegicos." });
  const op8 = policy({ id: "o8", slug: "opcion-8-x-Vol", fuenteComentario: "No acumulable con otros descuentos estrategicos. Excluido monoparentales, mínimo 2 adultos." });
  const titular: Miembro = { tipo: "Titular", rango: "36-40" };
  const pareja: Miembro = { tipo: "Esposo/a", rango: "36-40" };
  const hijo: Miembro = { tipo: "Hijo/a", rango: "Hijo 1" };

  it("un titular con 2 hijos no accede", () => {
    for (const p of [op4, op8]) expect(isPolicyMemberEligible(p, [titular, hijo, hijo], true)).toBe(false);
  });
  it("un titular solo tampoco (hacen falta 2 adultos)", () => {
    for (const p of [op4, op8]) expect(cumpleExclusionesComposicion(p, [titular], false)).toBe(false);
  });
  it("un familiar a cargo no cuenta como segundo adulto", () => {
    expect(isPolicyMemberEligible(op4, [titular, { tipo: "Familiar a cargo", rango: "Familiar a cargo" }], false)).toBe(false);
  });
  it("una pareja accede, con o sin hijos, también en AMBA de 26-35", () => {
    for (const p of [op4, op8]) {
      expect(isPolicyMemberEligible(p, [titular, pareja], false)).toBe(true);
      expect(isPolicyMemberEligible(p, [titular, pareja, hijo, hijo], false)).toBe(true);
      expect(isPolicyMemberEligible(p, [{ tipo: "Titular", rango: "26-35" }, { tipo: "Esposo/a", rango: "26-35" }, hijo], true)).toBe(true);
    }
  });
});

describe("filial sin distinguir mayúsculas ni acentos", () => {
  const dto = policy({ id: "d", slug: "dto-mes-36-50-noa-catamarca-Obl", grupo: "tactico", zonaFilial: "NOA,CATAMARCA" });
  it("la filial Catamarca toma el descuento cargado como CATAMARCA", () => {
    expect(isZonaOk(dto, "Catamarca")).toBe(true);
    expect(isZonaOk(dto, "NOA")).toBe(true);
    expect(isZonaOk(policy({ id: "c", zonaFilial: "CORDOBA" }), "Córdoba")).toBe(true);
  });
  it("otra filial sigue sin tomarlo", () => {
    expect(isZonaOk(dto, "Rosario")).toBe(false);
    expect(isZonaOk(dto, "Santa Fe")).toBe(false);
  });
});

describe("RF-136: aplica solo hasta 60 años", () => {
  const op4 = policy({ id: "o4", slug: "opcion-4-Obl", fuenteComentario: "Aplica solo hasta 60 años. Excluido monoparentales, mínimo 2 adultos. No acumulable con otros descuentos estartegicos." });
  const pareja = (a: string, b: string): Miembro[] => [{ tipo: "Titular", rango: a }, { tipo: "Esposo/a", rango: b }];
  const hijoMayor: Miembro = { tipo: "Hijo/a", rango: "40-49" };

  it("hasta 60 años accede; los hijos no cuentan para el tope", () => {
    expect(cumpleExclusionesComposicion(op4, pareja("51-60", "36-40"), false)).toBe(true);
    expect(isPolicyMemberEligible(op4, [...pareja("51-60", "51-60"), hijoMayor], true)).toBe(true);
  });
  it("con un titular o esposo/a mayor de 60 no accede (ni en el formulario ni en el motor)", () => {
    for (const m of [pareja("61-65", "61-65"), pareja("66+", "66+"), pareja("36-40", "61-65")]) {
      expect(cumpleExclusionesComposicion(op4, m, false)).toBe(false);
      expect(isPolicyMemberEligible(op4, m, true)).toBe(false);
    }
  });
  it("una leyenda sin tope no limita la edad", () => {
    const op8 = policy({ id: "o8", fuenteComentario: "No acumulable con otros descuentos estrategicos. Excluido monoparentales, mínimo 2 adultos." });
    expect(cumpleExclusionesComposicion(op8, pareja("66+", "66+"), false)).toBe(true);
  });
});
