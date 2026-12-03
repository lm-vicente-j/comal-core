import { test, expect, type Page } from "@playwright/test";

// The desktop sidebar is the first child of the dashboard's main element.
// Scope to it so mobile navigation and page content cannot satisfy assertions.
const sidebar = (page: Page) => page.locator("main > div").first();
const inventory = (page: Page) => sidebar(page).getByRole("link", { name: "Inventario", exact: true });

async function openInventory(page: Page) {
    await page.goto("/pos");
    await sidebar(page).getByRole("button", { name: "Gestión", exact: true }).click();
    await inventory(page).click();
    await expect(page).toHaveURL(/\/admin\/inventory$/);
    await expect(inventory(page)).toHaveClass(/bg-orange-400/);
}

test.describe("desktop module menu on reload", { tag: "@desktop-only" }, () => {
    for (const pendingMenu of ["principal", "Finanzas"] as const) {
      test(`reload restores the active page's module after browsing ${pendingMenu}`, async ({ page }) => {
        await openInventory(page);
        await sidebar(page).getByRole("button", { name: "Volver", exact: true }).click();
        if (pendingMenu === "Finanzas") {
            await sidebar(page).getByRole("button", { name: "Finanzas", exact: true }).click();
            await expect(sidebar(page).getByRole("link", { name: "Ahorros", exact: true })).toBeVisible();
        } else {
            await expect(sidebar(page).getByRole("button", { name: "Gestión", exact: true })).toBeVisible();
        }

        // Browsing menu groups does not navigate: Inventory is still the active page.
        await expect(page).toHaveURL(/\/admin\/inventory$/);
        await page.reload();
        await expect(page).toHaveURL(/\/admin\/inventory$/);

        // Wait for the final state, independently of the initial hydration flash.
        await expect(inventory(page), "Reload must reveal the module containing the active page").toBeVisible();
        await expect(inventory(page)).toHaveClass(/bg-orange-400/);
        await expect(sidebar(page).getByRole("button", { name: "Volver", exact: true })).toBeVisible();
      });
    }

    test("reload never paints a different menu before restoring the saved module", async ({ page }, testInfo) => {
        await openInventory(page);

        // Hold external Next.js scripts to expose the actual server-rendered UI.
        // Do not mock storage, change the HTML, or depend on a lucky screenshot.
        let releaseScripts!: () => void;
        const scriptsReleased = new Promise<void>(resolve => { releaseScripts = resolve; });
        let heldScripts = 0;
        const scriptPattern = /\/_next\/static\/.*\.js(?:\?.*)?$/;
        await page.route(scriptPattern, async route => {
            heldScripts++;
            await scriptsReleased;
            await route.continue();
        });

        let beforeHydration: string[] = [];
        try {
            await page.reload({ waitUntil: "commit" });
            await expect.poll(() => heldScripts).toBeGreaterThan(0);
            await expect(page.locator("main")).toBeVisible();
            // Let the initial HTML reach a paint with the stylesheets applied.
            await page.waitForFunction(() => [...document.querySelectorAll('link[rel="stylesheet"]')]
                .every(link => (link as HTMLLinkElement).sheet !== null));
            await page.evaluate(() => new Promise<void>(resolve => {
                requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
            }));
            beforeHydration = (await sidebar(page).locator("a:visible, button:visible").allTextContents())
                .map(text => text.trim());
            await testInfo.attach("menu-before-hydration", {
                body: await page.screenshot(), contentType: "image/png",
            });
        } finally {
            releaseScripts();
            await page.unrouteAll({ behavior: "wait" });
        }

        // Prove restoration succeeds: this regression is about what appeared earlier.
        await expect(inventory(page)).toBeVisible();
        await expect(inventory(page)).toHaveClass(/bg-orange-400/);
        const afterHydration = (await sidebar(page).locator("a:visible, button:visible").allTextContents())
            .map(text => text.trim());
        await testInfo.attach("menu-after-hydration", {
            body: await page.screenshot(), contentType: "image/png",
        });
        await testInfo.attach("menu-transition", {
            body: JSON.stringify({ beforeHydration, afterHydration }, null, 2),
            contentType: "application/json",
        });

        // A neutral loading placeholder is acceptable; an unrelated menu is not.
        const expectedItems = ["Deudores", "Inventario", "Menu", "CRM", "Volver"];
        expect(beforeHydration.filter(label => !expectedItems.includes(label)),
            "The first paint must not show another menu before restoring Gestión").toEqual([]);
    });
});
