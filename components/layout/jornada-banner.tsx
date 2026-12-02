import { formatCurrencyCents } from "@/lib/scaled-values";
import Link from "next/link";
import { AlertTriangle, AlertCircle, ArrowRight, CalendarDays } from "lucide-react";
import {
  DropdownMenuItem,
  DropdownMenuLabel,
} from "@radix-ui/react-dropdown-menu";
import {
  getActiveJornadaWithStats,
  hasOpenJornada,
} from "@/lib/actions/jornada";
import { auth } from "@/lib/auth";
import { canCurrentUser } from "@/lib/server-permissions";
import type { RolePermissions } from "@/lib/permissions";
import { JornadaHeaderPopover } from "@/components/layout/jornada-header-popover";

const DESKTOP_PILL_BASE =
  "inline-flex h-10 items-center gap-2 rounded-full border px-3.5 text-sm font-medium whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-offset-2";

export default async function JornadaBanner({
  role,
  permissions,
  mobile = false,
}: { role?: string; permissions?: RolePermissions; mobile?: boolean } = {}) {
  const userRole = role ?? (await auth())?.user?.role;
  if (!userRole) return null;
  const mayViewCash =
    permissions?.["jornada.viewCash"] ??
    (await canCurrentUser("jornada.viewCash"));
  const mayOpenOrClose = permissions
    ? permissions["jornada.open"] || permissions["jornada.close"]
    : (await canCurrentUser("jornada.open")) ||
      (await canCurrentUser("jornada.close"));
  const mayReconcile = permissions
    ? permissions["jornada.reconcile"]
    : await canCurrentUser("jornada.reconcile");

  if (!mayViewCash) {
    const open = await hasOpenJornada();
    if (mobile) {
      if (mayOpenOrClose)
        return (
          <DropdownMenuItem
            asChild
            className="flex min-h-10 cursor-pointer items-center gap-3 rounded-sm px-2 py-1.5 text-sm outline-0 data-highlighted:bg-gray-100"
          >
            <Link href="/admin/jornada">
              <CalendarDays
                aria-hidden="true"
                className="m-1 size-4 shrink-0"
              />
              <span>{open ? "Open shift controls" : "Open shift"}</span>
            </Link>
          </DropdownMenuItem>
        );
      if (mayReconcile)
        return (
          <DropdownMenuItem
            asChild
            className="flex min-h-10 cursor-pointer items-center gap-3 rounded-sm px-2 py-1.5 text-sm outline-0 data-highlighted:bg-gray-100"
          >
            <Link href="/admin/jornada">
              <CalendarDays
                aria-hidden="true"
                className="m-1 size-4 shrink-0"
              />
              <span>{open ? "Contar caja" : "Historial de caja"}</span>
            </Link>
          </DropdownMenuItem>
        );
      return (
        <DropdownMenuLabel className="flex items-start gap-3 px-2 py-2 text-sm text-gray-700">
          <CalendarDays aria-hidden="true" className="m-1 size-4 shrink-0" />
          <span>
            {open ? "Jornada activa" : "Sin jornada activa"}
            {!open && !mayOpenOrClose && (
              <span className="block text-xs text-red-800">
                Ask an authorized supervisor to open it.
              </span>
            )}
            {mayOpenOrClose && (
              <span className="block text-xs text-blue-700">
                {open ? "Open the shift controls" : "Open the shift"}
              </span>
            )}
          </span>
        </DropdownMenuLabel>
      );
    }
    if (open && mayReconcile && !mayOpenOrClose)
      return (
        <Link
          href="/admin/jornada"
          className={`${DESKTOP_PILL_BASE} border-amber-200/90 bg-amber-50/90 text-amber-900 hover:bg-amber-100/80 focus-visible:outline-amber-600`}
        >
          <CalendarDays aria-hidden="true" className="size-4 shrink-0" />
          <span>Contar caja</span>
        </Link>
      );
    if (!open && mayReconcile && !mayOpenOrClose)
      return (
        <Link
          href="/admin/jornada"
          className={`${DESKTOP_PILL_BASE} border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 focus-visible:outline-slate-500`}
        >
          <CalendarDays aria-hidden="true" className="size-4 shrink-0" />
          <span>Historial de caja</span>
        </Link>
      );
    if (open && !mayOpenOrClose) return null;
    if (open && mayOpenOrClose)
      return (
        <Link
          href="/admin/jornada"
          className={`${DESKTOP_PILL_BASE} border-amber-200/90 bg-amber-50/90 text-amber-900 hover:bg-amber-100/80 focus-visible:outline-amber-600`}
        >
          <CalendarDays aria-hidden="true" className="size-4 shrink-0" />
          <span>Open shift controls</span>
        </Link>
      );
    if (mayOpenOrClose)
      return (
        <Link
          href="/admin/jornada"
          className={`${DESKTOP_PILL_BASE} border-red-200/90 bg-red-50/90 text-red-800 hover:bg-red-100/80 focus-visible:outline-red-600`}
        >
          <AlertCircle aria-hidden="true" className="size-4 shrink-0 text-red-600" />
          <span>Open shift</span>
        </Link>
      );

    return (
      <JornadaHeaderPopover
        tone="red"
        panelAriaLabel="Estado de jornada"
        trigger={
          <>
            <AlertCircle
              aria-hidden="true"
              className="size-4 shrink-0 text-red-600"
            />
            <span className="whitespace-nowrap">Sin jornada activa</span>
          </>
        }
      >
        <div className="flex items-center gap-2 text-sm font-semibold text-red-900">
          <AlertCircle aria-hidden="true" className="size-4 shrink-0 text-red-600" />
          <span>Sin jornada activa</span>
        </div>
        <p className="mt-2 text-sm leading-relaxed text-gray-600">
          No hay jornada activa. Las ventas y gastos están bloqueados; solicite
          a un administrador abrirla.
        </p>
      </JornadaHeaderPopover>
    );
  }

  const data = await getActiveJornadaWithStats();
  if (!data) return null;

  if (mobile) {
    const openerName = data.state === "OTHER_OPEN"
      ? Array.from(data.jornada.openedByUser?.name ?? "")
      : [];
    const displayedName = openerName.length > 12
      ? `${openerName.slice(0, 12).join("")}...`
      : openerName.join("");

    return (
      <DropdownMenuItem
        asChild
        className="flex min-h-10 cursor-pointer items-center gap-3 rounded-sm px-2 py-1.5 text-sm outline-0 data-highlighted:bg-gray-100"
      >
        <Link href="/admin/jornada">
          <CalendarDays aria-hidden="true" className="m-1 size-4 shrink-0" />
          <span>
            {data.state === "NO_JORNADA"
              ? "Abrir jornada"
              : `Jornada #${data.jornada.id}`}
            {data.state === "OTHER_OPEN" && (
              <span className="block text-xs text-amber-800">
                {displayedName
                  ? `De ${displayedName} · pendiente`
                  : "Pendiente de cerrar"}
              </span>
            )}
            {data.state === "OWN_OPEN" && (
              <span className="block text-xs text-emerald-700 tabular-nums">
                Caja: {formatCurrencyCents(data.stats.expectedCash)}
              </span>
            )}
          </span>
        </Link>
      </DropdownMenuItem>
    );
  }

  if (data.state === "NO_JORNADA") {
    return (
      <JornadaHeaderPopover
        tone="red"
        panelAriaLabel="Sin jornada activa"
        trigger={
          <>
            <AlertCircle
              aria-hidden="true"
              className="size-4 shrink-0 text-red-600"
            />
            <span className="whitespace-nowrap">Sin jornada activa</span>
          </>
        }
      >
        <div className="flex items-center gap-2 text-sm font-semibold text-red-900">
          <AlertCircle aria-hidden="true" className="size-4 shrink-0 text-red-600" />
          <span>Sin jornada activa</span>
        </div>
        <p className="mt-2 text-sm leading-relaxed text-gray-600">
          No hay jornada activa. Las ventas y gastos están bloqueados.
        </p>
        <Link
          href="/admin/jornada"
          className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-lg bg-red-600 px-3 py-2 text-sm font-medium text-white transition-colors hover:bg-red-700"
        >
          Abrir jornada
        </Link>
      </JornadaHeaderPopover>
    );
  }

  if (data.state === "OTHER_OPEN") {
    return (
      <JornadaHeaderPopover
        tone="amber"
        panelAriaLabel={`Jornada #${data.jornada.id} pendiente`}
        trigger={
          <>
            <AlertTriangle
              aria-hidden="true"
              className="size-4 shrink-0 text-amber-600"
            />
            <span className="whitespace-nowrap">Jornada #{data.jornada.id}</span>
            <span aria-hidden="true" className="h-3.5 w-px bg-amber-300/80" />
            <span className="whitespace-nowrap text-xs font-semibold text-amber-800">
              Pendiente
            </span>
          </>
        }
      >
        <div className="flex items-center justify-between gap-2">
          <span className="text-sm font-semibold text-gray-900">
            Jornada #{data.jornada.id}
          </span>
          <span className="inline-flex items-center rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800">
            Pendiente
          </span>
        </div>
        <p className="mt-2 text-sm leading-relaxed text-amber-900 wrap-break-word">
          Jornada #{data.jornada.id} abierta por{" "}
          <strong>{data.jornada.openedByUser?.name}</strong> — pendiente de
          cerrar
        </p>
        <Link
          href="/admin/jornada"
          className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-lg bg-amber-600 px-3 py-2 text-sm font-medium text-white transition-colors hover:bg-amber-700"
        >
          Cerrar y abrir nueva
        </Link>
      </JornadaHeaderPopover>
    );
  }

  const {
    expectedCash,
    cashSales,
    debtCollectedCash,
    cashBills,
    cashSalaries,
  } = data.stats;
  return (
    <JornadaHeaderPopover
      tone="emerald"
      panelAriaLabel={`Resumen de Jornada #${data.jornada.id}`}
      trigger={
        <>
          <span
            aria-hidden="true"
            className="size-2 shrink-0 rounded-full bg-emerald-500 ring-2 ring-emerald-200"
          />
          <span className="whitespace-nowrap">Jornada #{data.jornada.id}</span>
          <span aria-hidden="true" className="h-3.5 w-px bg-emerald-300/80" />
          <span className="whitespace-nowrap font-semibold tabular-nums text-emerald-950">
            {formatCurrencyCents(expectedCash)}
          </span>
        </>
      }
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-semibold text-gray-900">
          Jornada #{data.jornada.id}
        </span>
        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700">
          Activa
        </span>
      </div>

      <div className="mt-3 rounded-lg border border-emerald-100 bg-emerald-50/70 px-3 py-2.5">
        <p className="text-xs text-emerald-800/80">Esperado en caja</p>
        <p className="mt-0.5 text-xl font-bold tabular-nums text-emerald-950">
          {formatCurrencyCents(expectedCash)}
        </p>
      </div>

      <dl className="mt-3 space-y-2 text-sm">
        <div className="flex items-center justify-between gap-2">
          <dt className="text-gray-600">Ventas efectivo</dt>
          <dd className="font-medium tabular-nums text-gray-900">
            {formatCurrencyCents(cashSales)}
          </dd>
        </div>
        <div className="flex items-center justify-between gap-2">
          <dt className="text-gray-600">Cobros de fiado</dt>
          <dd className="font-medium tabular-nums text-gray-900">
            {formatCurrencyCents(debtCollectedCash)}
          </dd>
        </div>
        <div className="flex items-center justify-between gap-2">
          <dt className="text-gray-600">Egresos</dt>
          <dd className="font-medium tabular-nums text-gray-900">
            {formatCurrencyCents(BigInt(cashBills) + BigInt(cashSalaries))}
          </dd>
        </div>
      </dl>

      <div className="mt-3 border-t border-gray-100 pt-3">
        <Link
          href="/admin/jornada"
          className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-2 text-sm font-medium text-white transition-colors hover:bg-emerald-700"
        >
          <span>Ver detalles</span>
          <ArrowRight aria-hidden="true" className="size-4" />
        </Link>
      </div>
    </JornadaHeaderPopover>
  );
}
