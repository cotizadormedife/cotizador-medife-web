import { describe, expect, it } from "vitest";
import { diasDeLosMeses, diasDelMes, fechasPorDefecto, fmtFechaAR, fmtFechaHoraAR, inicioDiaAR, inicioDiaSiguienteAR } from "./fechas";

describe("fmtFechaHoraAR / fmtFechaAR", () => {
  it("muestra la hora de Argentina (UTC-3), no la del servidor", () => {
    // 19:30 UTC == 16:30 en Argentina (caso real: última cotización del 07/10).
    expect(fmtFechaHoraAR("2026-10-07T19:30:21.710888+00:00")).toContain("16:30:21");
  });

  it("después de las 21:00 de Argentina la fecha sigue siendo la del día (en UTC ya es el siguiente)", () => {
    // 22:30 del 30/09 en Argentina == 01:30 UTC del 01/10.
    const iso = "2026-10-01T01:30:00+00:00";
    expect(fmtFechaAR(iso)).toBe("30/9/2026");
    expect(fmtFechaHoraAR(iso)).toContain("22:30:00");
  });
});

describe("filtros por día", () => {
  it("'desde' arranca a las 00:00 de Argentina", () => {
    expect(inicioDiaAR("2026-10-07")).toBe("2026-10-07T00:00:00-03:00");
  });

  it("'hasta' inclusivo = inicio del día siguiente (también al cruzar fin de mes y de año)", () => {
    expect(inicioDiaSiguienteAR("2026-10-07")).toBe("2026-10-08T00:00:00-03:00");
    expect(inicioDiaSiguienteAR("2026-09-30")).toBe("2026-10-01T00:00:00-03:00");
    expect(inicioDiaSiguienteAR("2026-12-31")).toBe("2027-01-01T00:00:00-03:00");
  });

  it("una cotización de las 22:00 de Argentina entra en su día, no en el siguiente", () => {
    const cotizacion = new Date("2026-10-08T01:00:00+00:00").getTime(); // 22:00 del 07/10 en Argentina
    const desde = new Date(inicioDiaAR("2026-10-07")!).getTime();
    const hastaExcl = new Date(inicioDiaSiguienteAR("2026-10-07")!).getTime();
    expect(cotizacion >= desde && cotizacion < hastaExcl).toBe(true);
  });

  it("valores vacíos o con formato inválido se ignoran (null)", () => {
    for (const malo of [undefined, "", "07/10/2026", "2026-10-7", "x; drop table"]) {
      expect(inicioDiaAR(malo)).toBeNull();
      expect(inicioDiaSiguienteAR(malo)).toBeNull();
    }
  });
});

describe("diasDelMes / diasDeLosMeses (filtro de fechas de Todas las cotizaciones)", () => {
  it("primer y último día del mes, con bisiestos y fin de año", () => {
    expect(diasDelMes("2026-10")).toEqual({ desde: "2026-10-01", hasta: "2026-10-31" });
    expect(diasDelMes("2026-02")).toEqual({ desde: "2026-02-01", hasta: "2026-02-28" });
    expect(diasDelMes("2028-02")).toEqual({ desde: "2028-02-01", hasta: "2028-02-29" });
    expect(diasDelMes("2026-12")).toEqual({ desde: "2026-12-01", hasta: "2026-12-31" });
  });
  it("de varios meses: desde el primer día del primero hasta el último día del último", () => {
    expect(diasDeLosMeses(["2026-10", "2026-08", "2026-09"])).toEqual({ desde: "2026-08-01", hasta: "2026-10-31" });
    expect(diasDeLosMeses([])).toBeNull();
  });
});

describe("fechasPorDefecto (RF-129)", () => {
  it("Hasta = hoy y Desde = un mes atrás (hora de Argentina)", () => {
    expect(fechasPorDefecto(new Date("2026-12-07T15:00:00Z"))).toEqual({ desde: "2026-11-07", hasta: "2026-12-07" });
  });

  it("usa el día de Argentina: a las 22:00 del 07/12 (01:00 UTC del 08) sigue siendo 07/12", () => {
    expect(fechasPorDefecto(new Date("2026-12-08T01:00:00Z"))).toEqual({ desde: "2026-11-07", hasta: "2026-12-07" });
  });

  it("cruza el año: enero → diciembre del año anterior", () => {
    expect(fechasPorDefecto(new Date("2027-01-15T12:00:00Z"))).toEqual({ desde: "2026-12-15", hasta: "2027-01-15" });
  });

  it("si el mes anterior no tiene ese día, usa su último día (31/03 → 28/02)", () => {
    expect(fechasPorDefecto(new Date("2027-03-31T12:00:00Z"))).toEqual({ desde: "2027-02-28", hasta: "2027-03-31" });
    expect(fechasPorDefecto(new Date("2026-05-31T12:00:00Z"))).toEqual({ desde: "2026-04-30", hasta: "2026-05-31" });
  });
});
