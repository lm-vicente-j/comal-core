import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RolePermissions } from "@/lib/permissions";

const mockAuth = vi.fn();
const mockCanCurrentUser = vi.fn();
const mockGetActiveJornadaWithStats = vi.fn();
const mockHasOpenJornada = vi.fn();

vi.mock("@/lib/auth", () => ({
  auth: () => mockAuth(),
}));

vi.mock("@/lib/server-permissions", () => ({
  canCurrentUser: (cap: string) => mockCanCurrentUser(cap),
}));

vi.mock("@/lib/actions/jornada", () => ({
  getActiveJornadaWithStats: () => mockGetActiveJornadaWithStats(),
  hasOpenJornada: () => mockHasOpenJornada(),
}));

vi.mock("@radix-ui/react-dropdown-menu", () => ({
  DropdownMenuItem: ({
    children,
    asChild,
    ...props
  }: {
    children?: React.ReactNode;
    asChild?: boolean;
    [key: string]: unknown;
  }) => {
    void asChild;
    return React.createElement("div", { role: "menuitem", ...props }, children);
  },
  DropdownMenuLabel: ({
    children,
    ...props
  }: {
    children?: React.ReactNode;
    [key: string]: unknown;
  }) => React.createElement("div", props, children),
}));

vi.mock("next/link", () => ({
  default: ({
    children,
    href,
    ...props
  }: {
    children?: React.ReactNode;
    href: string;
    [key: string]: unknown;
  }) => React.createElement("a", { href, ...props }, children),
}));

import JornadaBanner from "@/components/layout/jornada-banner";

function makePermissions(overrides: Partial<RolePermissions> = {}): RolePermissions {
  return {
    "jornada.viewCash": false,
    "jornada.open": false,
    "jornada.close": false,
    "jornada.reconcile": false,
    ...overrides,
  } as RolePermissions;
}

describe("JornadaBanner header pill and mobile menu", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuth.mockResolvedValue({ user: { role: "OWNER" } });
    mockCanCurrentUser.mockResolvedValue(false);
    mockHasOpenJornada.mockResolvedValue(false);
    mockGetActiveJornadaWithStats.mockResolvedValue(null);
  });

  it("renders OWN_OPEN desktop pill with expected cash, breakdown popover, and BigInt expenses", async () => {
    mockGetActiveJornadaWithStats.mockResolvedValue({
      state: "OWN_OPEN",
      jornada: { id: 12 },
      stats: {
        expectedCash: 125000,
        cashSales: 100000,
        debtCollectedCash: 30000,
        cashBills: "10000000000000000",
        cashSalaries: 5000,
      },
    });

    const el = await JornadaBanner({
      role: "OWNER",
      permissions: makePermissions({ "jornada.viewCash": true, "jornada.open": true, "jornada.close": true }),
    });
    expect(el).not.toBeNull();
    const html = renderToStaticMarkup(el!);

    expect(html).toContain("Jornada #12");
    expect(html).toContain("$1250.00");
    expect(html).toContain("Esperado en caja");
    expect(html).toContain("Ventas efectivo");
    expect(html).toContain("$1000.00");
    expect(html).toContain("Cobros de fiado");
    expect(html).toContain("$300.00");
    expect(html).toContain("Egresos");
    expect(html).toContain("100000000000050.00");
    expect(html).toContain('href="/admin/jornada"');
    expect(html).toContain("Ver detalles");
  });

  it("formats negative expectedCash as -$50.00 in OWN_OPEN desktop pill", async () => {
    mockGetActiveJornadaWithStats.mockResolvedValue({
      state: "OWN_OPEN",
      jornada: { id: 4 },
      stats: {
        expectedCash: -5000,
        cashSales: 0,
        debtCollectedCash: 0,
        cashBills: 5000,
        cashSalaries: 0,
      },
    });

    const el = await JornadaBanner({
      role: "OWNER",
      permissions: makePermissions({ "jornada.viewCash": true }),
    });
    const html = renderToStaticMarkup(el!);

    expect(html).toContain("-$50.00");
    expect(html).not.toContain("$-50.00");
  });

  it("renders OTHER_OPEN desktop pill with Pendiente status and opener details in popover", async () => {
    mockGetActiveJornadaWithStats.mockResolvedValue({
      state: "OTHER_OPEN",
      jornada: { id: 12, openedByUser: { name: "Supervisor Demo" } },
    });

    const el = await JornadaBanner({
      role: "OWNER",
      permissions: makePermissions({ "jornada.viewCash": true, "jornada.close": true }),
    });
    const html = renderToStaticMarkup(el!);

    expect(html).toContain("Jornada #12");
    expect(html).toContain("Pendiente");
    expect(html).toContain("Supervisor Demo");
    expect(html).toContain("Cerrar y abrir nueva");
    expect(html).toContain('href="/admin/jornada"');
  });

  it("renders NO_JORNADA desktop pill with Sin jornada activa and Abrir jornada CTA", async () => {
    mockGetActiveJornadaWithStats.mockResolvedValue({ state: "NO_JORNADA" });

    const el = await JornadaBanner({
      role: "OWNER",
      permissions: makePermissions({ "jornada.viewCash": true, "jornada.open": true }),
    });
    const html = renderToStaticMarkup(el!);

    expect(html).toContain("Sin jornada activa");
    expect(html).toContain("No hay jornada activa. Las ventas y gastos están bloqueados.");
    expect(html).toContain("Abrir jornada");
    expect(html).toContain('href="/admin/jornada"');
  });

  it("renders direct link pills or null for !mayViewCash desktop variants without leaking cash numbers", async () => {
    const reconcileOnly = makePermissions({ "jornada.reconcile": true });
    mockHasOpenJornada.mockResolvedValue(true);
    const contarHtml = renderToStaticMarkup(
      (await JornadaBanner({ role: "STAFF", permissions: reconcileOnly }))!
    );
    expect(contarHtml).toContain("Contar caja");
    expect(contarHtml).toContain('href="/admin/jornada"');
    expect(contarHtml).not.toContain("Esperado");

    mockHasOpenJornada.mockResolvedValue(false);
    const historialHtml = renderToStaticMarkup(
      (await JornadaBanner({ role: "STAFF", permissions: reconcileOnly }))!
    );
    expect(historialHtml).toContain("Historial de caja");
    expect(historialHtml).toContain('href="/admin/jornada"');

    const openClosePerms = makePermissions({ "jornada.open": true });
    mockHasOpenJornada.mockResolvedValue(true);
    const controlsHtml = renderToStaticMarkup(
      (await JornadaBanner({ role: "SUPERVISOR", permissions: openClosePerms }))!
    );
    expect(controlsHtml).toContain("Open shift controls");

    mockHasOpenJornada.mockResolvedValue(false);
    const openShiftHtml = renderToStaticMarkup(
      (await JornadaBanner({ role: "SUPERVISOR", permissions: openClosePerms }))!
    );
    expect(openShiftHtml).toContain("Open shift");

    const staffNoPerms = makePermissions();
    mockHasOpenJornada.mockResolvedValue(true);
    expect(await JornadaBanner({ role: "STAFF", permissions: staffNoPerms })).toBeNull();

    mockHasOpenJornada.mockResolvedValue(false);
    const staffClosedHtml = renderToStaticMarkup(
      (await JornadaBanner({ role: "STAFF", permissions: staffNoPerms }))!
    );
    expect(staffClosedHtml).toContain("Sin jornada activa");
    expect(staffClosedHtml).toContain("solicite a un administrador abrirla");
  });

  it("keeps mobile={true} menu item formatting unchanged", async () => {
    mockGetActiveJornadaWithStats.mockResolvedValue({
      state: "OWN_OPEN",
      jornada: { id: 12 },
      stats: { expectedCash: 45000, cashSales: 45000, debtCollectedCash: 0, cashBills: 0, cashSalaries: 0 },
    });

    const ownMobileHtml = renderToStaticMarkup(
      (await JornadaBanner({
        role: "OWNER",
        permissions: makePermissions({ "jornada.viewCash": true }),
        mobile: true,
      }))!
    );
    expect(ownMobileHtml).toContain("Jornada #12");
    expect(ownMobileHtml).toContain("Caja: $450.00");

    mockGetActiveJornadaWithStats.mockResolvedValue({
      state: "OTHER_OPEN",
      jornada: { id: 12, openedByUser: { name: "A".repeat(20) } },
    });
    const otherMobileHtml = renderToStaticMarkup(
      (await JornadaBanner({
        role: "OWNER",
        permissions: makePermissions({ "jornada.viewCash": true }),
        mobile: true,
      }))!
    );
    expect(otherMobileHtml).toContain(`De ${"A".repeat(12)}... · pendiente`);
  });
});
