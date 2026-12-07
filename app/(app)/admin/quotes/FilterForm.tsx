"use client";

import { useState } from "react";

type Usuario = { id: string; nombre: string; apellido: string; email: string; empresa_id: string | null };
type Empresa = { id: string; nombre: string };

const labelStyle: React.CSSProperties = { display: "flex", flexDirection: "column", gap: 6, fontSize: 13, fontWeight: 600 };

// RF-129: logo de Excel (hoja blanca con una X verde) para el botón de exportar.
function LogoExcel() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true" style={{ flexShrink: 0 }}>
      <rect x="2" y="2" width="20" height="20" rx="3" fill="#ffffff" />
      <path d="M7.5 7.5l9 9M16.5 7.5l-9 9" stroke="#217346" strokeWidth="2.6" strokeLinecap="round" />
    </svg>
  );
}

// RF-53: los combos de Usuario y Empresa quedan cruzados — elegir una
// empresa limita el combo de Usuario a sus vendedores, y elegir un usuario
// reposiciona el combo de Empresa en la suya.
// RF-129: además de Filtrar, «Exportar a Excel» (con los filtros que están en pantalla) y
// «Limpiar filtros» (todo vuelve al valor por defecto y se busca de nuevo).
export default function FilterForm({
  desde,
  hasta,
  numero,
  orden,
  usuario,
  empresa,
  usuarios,
  empresas,
  scoped,
  desdePorDefecto,
  hastaPorDefecto,
}: {
  desde?: string;
  hasta?: string;
  numero?: string;
  orden?: string;
  usuario?: string;
  empresa?: string;
  usuarios: Usuario[];
  empresas: Empresa[];
  scoped: boolean;
  desdePorDefecto: string;
  hastaPorDefecto: string;
}) {
  const [usuarioSel, setUsuarioSel] = useState(usuario ?? "");
  const [empresaSel, setEmpresaSel] = useState(empresa ?? "");
  const [exportando, setExportando] = useState(false);
  const [errorExportar, setErrorExportar] = useState<string | null>(null);

  function onEmpresaChange(nuevaEmpresa: string) {
    setEmpresaSel(nuevaEmpresa);
    const actual = usuarios.find((u) => u.id === usuarioSel);
    if (nuevaEmpresa && actual && actual.empresa_id !== nuevaEmpresa) {
      setUsuarioSel("");
    }
  }

  function onUsuarioChange(nuevoUsuario: string) {
    setUsuarioSel(nuevoUsuario);
    const u = usuarios.find((x) => x.id === nuevoUsuario);
    if (u?.empresa_id) setEmpresaSel(u.empresa_id);
  }

  const usuariosVisibles = empresaSel ? usuarios.filter((u) => u.empresa_id === empresaSel) : usuarios;

  // Vuelve todos los campos al valor por defecto (Desde = hace un mes, Hasta = hoy, el resto vacío) y busca de nuevo.
  function limpiarFiltros() {
    const destino = `/admin/quotes?${new URLSearchParams({ desde: desdePorDefecto, hasta: hastaPorDefecto }).toString()}`;
    if (destino === window.location.pathname + window.location.search) window.location.reload();
    else window.location.assign(destino);
  }

  // Descarga el Excel con los filtros que están cargados en el formulario en este momento.
  async function exportarExcel(e: React.MouseEvent<HTMLButtonElement>) {
    const form = e.currentTarget.form;
    if (!form || exportando) return;
    const params = new URLSearchParams();
    new FormData(form).forEach((v, k) => {
      if (typeof v === "string") params.set(k, v);
    });
    setExportando(true);
    setErrorExportar(null);
    try {
      const res = await fetch(`/admin/quotes/export?${params.toString()}`, { credentials: "same-origin" });
      if (!res.ok) {
        const j = await res.json().catch(() => null);
        throw new Error(j?.error ?? "No se pudo generar el Excel. Probá de nuevo en un momento.");
      }
      const blob = await res.blob();
      const nombre = /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") ?? "")?.[1] ?? "Cotizaciones.xlsx";
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = nombre;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setErrorExportar(err instanceof Error ? err.message : "No se pudo generar el Excel.");
    } finally {
      setExportando(false);
    }
  }

  return (
    <form method="get" style={{ display: "flex", flexWrap: "wrap", gap: 14, alignItems: "flex-end" }}>
      <label style={labelStyle}>
        Desde
        <input type="date" name="desde" defaultValue={desde} />
      </label>
      <label style={labelStyle}>
        Hasta
        <input type="date" name="hasta" defaultValue={hasta} />
      </label>
      <label style={labelStyle}>
        N° de cotización
        <input type="number" inputMode="numeric" min={1} step={1} name="numero" defaultValue={numero ?? ""} />
      </label>
      <label style={labelStyle}>
        Usuario
        <select name="usuario" value={usuarioSel} onChange={(e) => onUsuarioChange(e.target.value)} style={{ width: 170 }}>
          <option value="">Todos</option>
          {usuariosVisibles.map((u) => (
            <option key={u.id} value={u.id}>
              {u.nombre} {u.apellido}
            </option>
          ))}
        </select>
      </label>
      {!scoped && (
        <label style={{ ...labelStyle, minWidth: 200 }}>
          Empresa / Equipo de Ventas / Broker
          <select name="empresa" value={empresaSel} onChange={(e) => onEmpresaChange(e.target.value)}>
            <option value="">Todas</option>
            {empresas.map((e) => (
              <option key={e.id} value={e.id}>
                {e.nombre}
              </option>
            ))}
          </select>
        </label>
      )}
      <label style={labelStyle}>
        Ordenar por
        <select name="orden" defaultValue={orden ?? "fecha"}>
          <option value="fecha">Fecha</option>
          <option value="usuario">Usuario</option>
        </select>
      </label>
      <button type="submit" className="btn-primary">
        Filtrar
      </button>
      <button type="button" className="btn-excel" onClick={exportarExcel} disabled={exportando} title="Descarga en Excel el resultado de esta búsqueda">
        <LogoExcel />
        {exportando ? "Generando Excel…" : "Exportar a Excel"}
      </button>
      <button type="button" className="btn-limpiar" onClick={limpiarFiltros} disabled={exportando}>
        Limpiar filtros
      </button>
      {errorExportar && (
        <p role="alert" style={{ flexBasis: "100%", margin: 0, color: "#c0392b", fontSize: 13 }}>
          {errorExportar}
        </p>
      )}
    </form>
  );
}
