import { test, expect } from "@playwright/test";
import { Pool } from "pg";
import { E2E_DATABASE_URL } from "../../playwright.config";
import { confirmAccessChange } from "../helpers/e2e-confirmation";

test.use({ actionTimeout: 15_000 });

test("SSE updates a second terminal selectively and idle terminals do not poll", async ({ page, browser }) => {
  test.setTimeout(120_000);
  const pool = new Pool({ connectionString: E2E_DATABASE_URL });
  const context = await browser.newContext({ storageState: "tests/e2e/.auth/admin.json" });
  const unrelatedContext = await browser.newContext({ storageState: "tests/e2e/.auth/admin.json" });
  const listener = await context.newPage();
  const unrelated = await unrelatedContext.newPage();
  const name = `SSE issue72 ${Date.now()}`;
  let supplyId: number | undefined;
  try {
    const inserted = await pool.query<{ id: number }>(
      'INSERT INTO supplies (name, "measureUnit", "currentStockMilliunits", "unitCostCents") VALUES ($1, \'kg\', 1000, 100) RETURNING id', [name],
    );
    supplyId = inserted.rows[0].id;
    const ready = listener.waitForResponse(response => response.url().endsWith("/api/events") && response.status() === 200);
    await listener.goto("http://localhost:3100/admin/inventory");
    await ready;
    const listenerRoot = listener.locator("div.hidden.md\\:flex");
    await listenerRoot.getByRole("textbox", { name: "Buscar insumo", exact: true }).fill(name);
    await expect(listenerRoot.getByRole("cell", { name, exact: true })).toBeVisible();

    await unrelated.goto("http://localhost:3100/admin/crm");
    await expect(unrelated.getByPlaceholder("Buscar cliente...").filter({ visible: true })).toBeVisible();
    await page.goto("/admin/inventory");
    const writerRoot = page.locator("div.hidden.md\\:flex");
    await writerRoot.getByRole("textbox", { name: "Buscar insumo", exact: true }).fill(name);
    await writerRoot.getByRole("cell", { name, exact: true }).click();

    // Let initial subscription catch-up and search requests finish before measuring.
    await page.waitForTimeout(2000);
    const reads: string[] = [];
    const unrelatedReads: string[] = [];
    listener.on("request", request => {
      if (request.method() === "POST" || request.headers()["rsc"] === "1") reads.push(request.url());
    });
    unrelated.on("request", request => {
      if (request.method() === "POST" || request.headers()["rsc"] === "1") unrelatedReads.push(request.url());
    });
    await page.waitForTimeout(11_000);
    expect(reads).toHaveLength(0);
    expect(unrelatedReads).toHaveLength(0);

    const form = writerRoot.locator("form:not([hidden])");
    await form.locator('input[name="name"]').fill(`${name} updated`);
    await form.getByRole("button", { name: "Actualizar", exact: true }).click();
    await expect(writerRoot.getByText("Insumo guardado exitosamente.")).toBeVisible();
    await expect(listenerRoot.getByRole("cell", { name: `${name} updated`, exact: true })).toBeVisible();
    expect(reads.length).toBeGreaterThan(0);
    expect(unrelatedReads).toHaveLength(0);
  } finally {
    await context.close(); await unrelatedContext.close();
    if (supplyId !== undefined) await pool.query("DELETE FROM supplies WHERE id = $1", [supplyId]);
    await pool.end();
  }
});

for (const width of [1280, 360]) {
  test(`the POS customer picker and selected account follow changes at width ${width}`, async ({ page, browser }) => {
    test.setTimeout(120_000);
    const context = await browser.newContext({ storageState: "tests/e2e/.auth/admin.json", viewport: { width, height: 800 } });
    const viewer = await context.newPage();
    const name = `SSE Customer ${width} ${Date.now()}`;
    const pool = new Pool({ connectionString: E2E_DATABASE_URL });
    try {
      await viewer.goto("http://localhost:3100/pos");
      if (width < 1024) await viewer.getByRole("button", { name: "Cliente", exact: true }).click();
      await viewer.getByRole("combobox").filter({ hasText: "Nombre de cliente", visible: true }).click();
      await expect(viewer.getByRole("option", { name: "Cliente Uno E2E", exact: true })).toBeVisible();
      await page.goto("/admin/crm");
      await page.getByPlaceholder("Nombre Completo").fill(name);
      await page.getByRole("button", { name: "Registrar Nuevo Cliente", exact: true }).click();
      await expect(viewer.getByRole("option", { name, exact: true })).toBeVisible();
      await viewer.getByRole("option", { name, exact: true }).click();
      await page.getByPlaceholder("Buscar cliente...").filter({ visible: true }).fill(name);
      await page.getByRole("cell", { name, exact: true }).click();
      const editor = page.locator("div.hidden.md\\:flex");
      await editor.locator('input[name="customerName"]').fill(`${name} updated`);
      await editor.locator('input[name="alias"]').filter({ visible: true }).fill("SSE alias");
      await editor.getByRole("button", { name: "Actualizar", exact: true }).click();
      await expect(viewer.getByRole("combobox").filter({ hasText: `${name} updated (SSE alias)`, visible: true })).toBeVisible();
    } finally {
      await context.close();
      await pool.query('DELETE FROM customer WHERE "customerName" = ANY($1::text[])', [[name, `${name} updated`]]);
      await pool.end();
    }
  });
}

test("the selected payroll employee follows user changes while the picker is closed", async ({ page, browser }) => {
  test.setTimeout(120_000);
  const pool = new Pool({ connectionString: E2E_DATABASE_URL });
  const name = `SSE Employee ${Date.now()}`;
  const updated = `${name} updated`;
  const context = await browser.newContext({ storageState: "tests/e2e/.auth/admin.json" });
  const viewer = await context.newPage();
  let userId: number | undefined;
  try {
    userId = (await pool.query<{ id: number }>("INSERT INTO users (name, role, active) VALUES ($1, 'STAFF', true) RETURNING id", [name])).rows[0].id;
    await viewer.goto("http://localhost:3100/admin/roster");
    await viewer.getByText("Seleccionar Empleado", { exact: true }).click();
    await viewer.getByRole("option", { name: new RegExp(name) }).click();
    await expect(viewer.getByRole("combobox").filter({ hasText: name })).toBeVisible();

    await page.goto("/admin/access");
    await page.getByRole("textbox", { name: "Buscar personal", exact: true }).fill(name);
    await page.getByRole("textbox", { name: `Nombre de ${name}`, exact: true }).fill(updated);
    await page.getByRole("button", { name: `Guardar nombre de ${name}`, exact: true }).click();
    await confirmAccessChange(page);
    await expect(page.getByRole("textbox", { name: `Nombre de ${updated}`, exact: true })).toBeVisible();
    await expect(viewer.getByRole("combobox").filter({ hasText: updated })).toBeVisible();
  } finally {
    await context.close();
    if (userId !== undefined) await pool.query("DELETE FROM users WHERE id = $1", [userId]);
    await pool.end();
  }
});
