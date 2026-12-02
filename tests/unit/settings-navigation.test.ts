import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_ROLE_PERMISSIONS } from "@/lib/permissions";

let mockPathname = "/pos";
let mockSubMenu = "";
const mockSetSubMenu = vi.fn();

vi.mock("next/navigation", () => ({
  usePathname: () => mockPathname,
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

vi.mock("@/lib/store", () => ({
  useStore: (selector: (state: { subMenu: string; setSubMenu: (name: string) => void }) => unknown) =>
    selector({ subMenu: mockSubMenu, setSubMenu: mockSetSubMenu }),
}));

vi.mock("@radix-ui/react-dialog", () => ({
  Root: ({ children }: { children?: React.ReactNode }) =>
    React.createElement("div", { "data-dialog-root": "true" }, children),
  Trigger: ({ children, ...props }: { children?: React.ReactNode; [key: string]: unknown }) =>
    React.createElement("button", { type: "button", ...props }, children),
  Portal: ({ children }: { children?: React.ReactNode }) =>
    React.createElement(React.Fragment, null, children),
  Overlay: (props: Record<string, unknown>) => React.createElement("div", props),
  Content: ({ children, ...props }: { children?: React.ReactNode; [key: string]: unknown }) =>
    React.createElement("div", props, children),
  Title: ({ children, ...props }: { children?: React.ReactNode; [key: string]: unknown }) =>
    React.createElement("h2", props, children),
  Description: ({ children, ...props }: { children?: React.ReactNode; [key: string]: unknown }) =>
    React.createElement("p", props, children),
  Close: ({ children, ...props }: { children?: React.ReactNode; [key: string]: unknown }) =>
    React.createElement("button", { type: "button", ...props }, children),
}));

import Sidebar from "@/components/layout/sidebar";
import MobileNav from "@/components/layout/mobile-nav";

describe("Ajustes container navigation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPathname = "/pos";
    mockSubMenu = "";
  });

  describe("Desktop Sidebar", () => {
    it("renders Ajustes as a container button for ADMIN and hides Access at top level", () => {
      const html = renderToStaticMarkup(
        React.createElement(Sidebar, {
          userRole: "ADMIN",
          permissions: DEFAULT_ROLE_PERMISSIONS.ADMIN,
        }),
      );

      expect(html).toContain("<button");
      expect(html).toContain("Ajustes");
      expect(html).toMatch(/<button[^>]*class="[^"]*w-16 lg:w-18 h-14 lg:h-18[^"]*"[^>]*>[\s\S]*?Ajustes<\/p><\/button>/);
      expect(html).not.toContain('href="/admin/settings"');
      expect(html).not.toContain('href="/admin/access"');
      expect(html).not.toContain(">Access<");
    });

    it("hides Ajustes, General, and Access from SUPERVISOR and STAFF at top level", () => {
      for (const role of ["SUPERVISOR", "STAFF"] as const) {
        const html = renderToStaticMarkup(
          React.createElement(Sidebar, {
            userRole: role,
            permissions: DEFAULT_ROLE_PERMISSIONS[role],
          }),
        );

        expect(html).not.toContain("Ajustes");
        expect(html).not.toContain("General");
        expect(html).not.toContain("Access");
        expect(html).not.toContain("/admin/settings");
        expect(html).not.toContain("/admin/access");
      }
    });

    it("shows General, Access, and Volver inside Ajustes for ADMIN and highlights active route", () => {
      mockSubMenu = "Ajustes";
      mockPathname = "/admin/settings";

      const settingsHtml = renderToStaticMarkup(
        React.createElement(Sidebar, {
          userRole: "ADMIN",
          permissions: DEFAULT_ROLE_PERMISSIONS.ADMIN,
        }),
      );

      expect(settingsHtml).toContain('href="/admin/settings"');
      expect(settingsHtml).toContain("General");
      expect(settingsHtml).toContain('href="/admin/access"');
      expect(settingsHtml).toContain("Access");
      expect(settingsHtml).toContain("Volver");
      expect(settingsHtml).toMatch(/href="\/admin\/settings"[^>]*class="[^"]*w-16 lg:w-18 h-14 lg:h-18/);
      expect(settingsHtml).toMatch(/href="\/admin\/access"[^>]*class="[^"]*w-16 lg:w-18 h-14 lg:h-18/);
      expect(settingsHtml).toMatch(/<button[^>]*class="[^"]*w-16 lg:w-18 h-14 lg:h-18[^"]*"[^>]*>[\s\S]*?Volver<\/p><\/button>/);
      expect(settingsHtml).toMatch(/href="\/admin\/settings"[^>]*class="[^"]*bg-orange-400/);
      expect(settingsHtml).toMatch(/href="\/admin\/access"[^>]*class="[^"]*bg-gray-200/);

      mockPathname = "/admin/access";
      const accessHtml = renderToStaticMarkup(
        React.createElement(Sidebar, {
          userRole: "ADMIN",
          permissions: DEFAULT_ROLE_PERMISSIONS.ADMIN,
        }),
      );

      expect(accessHtml).toMatch(/href="\/admin\/access"[^>]*class="[^"]*bg-orange-400/);
      expect(accessHtml).toMatch(/href="\/admin\/settings"[^>]*class="[^"]*bg-gray-200/);
    });

    it("falls back to top-level view without Ajustes when non-ADMIN has stale subMenu='Ajustes'", () => {
      mockSubMenu = "Ajustes";

      for (const role of ["SUPERVISOR", "STAFF"] as const) {
        const html = renderToStaticMarkup(
          React.createElement(Sidebar, {
            userRole: role,
            permissions: DEFAULT_ROLE_PERMISSIONS[role],
          }),
        );

        expect(html).not.toContain("Ajustes");
        expect(html).not.toContain("General");
        expect(html).not.toContain("Access");
        expect(html).not.toContain("Volver");
        expect(html).not.toContain("/admin/settings");
        expect(html).not.toContain("/admin/access");
      }
    });
  });

  describe("MobileNav", () => {
    it("groups General and Access under Ajustes for ADMIN without System or Sistema groups", () => {
      const html = renderToStaticMarkup(
        React.createElement(MobileNav, {
          userRole: "ADMIN",
          permissions: DEFAULT_ROLE_PERMISSIONS.ADMIN,
        }),
      );

      expect(html).toContain(">Ajustes<");
      expect(html).not.toContain(">System<");
      expect(html).not.toContain(">Sistema<");
      expect(html).toContain('href="/admin/settings"');
      expect(html).toContain("General");
      expect(html).toContain('href="/admin/access"');
      expect(html).toContain("Access");
    });

    it("marks Menu trigger and active item when pathname is /admin/settings or /admin/access", () => {
      mockPathname = "/admin/settings";
      const settingsHtml = renderToStaticMarkup(
        React.createElement(MobileNav, {
          userRole: "ADMIN",
          permissions: DEFAULT_ROLE_PERMISSIONS.ADMIN,
        }),
      );

      expect(settingsHtml).toMatch(/text-orange-500[^>]*>[\s\S]*?Menu/);
      expect(settingsHtml).toMatch(/href="\/admin\/settings"[^>]*class="[^"]*bg-orange-400/);
      expect(settingsHtml).toMatch(/href="\/admin\/access"[^>]*class="[^"]*bg-gray-100/);

      mockPathname = "/admin/access";
      const accessHtml = renderToStaticMarkup(
        React.createElement(MobileNav, {
          userRole: "ADMIN",
          permissions: DEFAULT_ROLE_PERMISSIONS.ADMIN,
        }),
      );

      expect(accessHtml).toMatch(/text-orange-500[^>]*>[\s\S]*?Menu/);
      expect(accessHtml).toMatch(/href="\/admin\/access"[^>]*class="[^"]*bg-orange-400/);
      expect(accessHtml).toMatch(/href="\/admin\/settings"[^>]*class="[^"]*bg-gray-100/);
    });

    it("hides Ajustes group, General, and Access from SUPERVISOR and STAFF", () => {
      for (const role of ["SUPERVISOR", "STAFF"] as const) {
        const html = renderToStaticMarkup(
          React.createElement(MobileNav, {
            userRole: role,
            permissions: DEFAULT_ROLE_PERMISSIONS[role],
          }),
        );

        expect(html).not.toContain(">Ajustes<");
        expect(html).not.toContain("General");
        expect(html).not.toContain("Access");
        expect(html).not.toContain("/admin/settings");
        expect(html).not.toContain("/admin/access");
      }
    });
  });
});
