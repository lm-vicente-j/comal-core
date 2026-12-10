import { expect, test } from "@playwright/test";
import { Pool } from "pg";
import { DEMO_ACCOUNTS } from "../../lib/demo/config";
import { DEMO_DATABASE_URL, DEMO_TEST_ORIGIN } from "../helpers/demo-env";

test("independent embedded sessions authorize a terminal, sync a waiter order, collect it, and revoke access", async ({ page }) => {
  await page.goto("/demo");
  const cash = page.frameLocator('iframe[title="Dispositivo Caja"]');
  const waiter = page.frameLocator('iframe[title="Dispositivo Mesero"]');
  const cashDocument = await (await page.locator('iframe[title="Dispositivo Caja"]').elementHandle())!.contentFrame();
  await cash.locator('input[name="email"]').fill(DEMO_ACCOUNTS.owner.email);
  await cash.locator('input[name="password"]').fill(DEMO_ACCOUNTS.owner.password);
  await cash.getByRole("button", { name: "Ingresar", exact: true }).click();
  await expect(cash.getByRole("button", { name: /Taco al pastor/ }).first()).toBeVisible();
  // A normal pair of same-origin frames would share the owner's session.
  await expect(waiter.getByRole("button", { name: "Ingresar", exact: true })).toBeVisible();
  await waiter.getByRole("button", { name: "Autorizar dispositivo", exact: true }).click();
  await waiter.getByRole("button", { name: "Solicitar acceso", exact: true }).click();
  await expect(waiter.getByRole("button", { name: /Esperando autorización/ })).toBeVisible();
  await cashDocument!.goto(`${DEMO_TEST_ORIGIN}/admin/access`);
  await cash.getByRole("tab", { name: "Dispositivos", exact: true }).click();
  const request = cash.getByRole("listitem").filter({ has: cash.getByRole("button", { name: "Autorizar", exact: true }) }).last();
  await request.getByLabel("Nombre del dispositivo", { exact: true }).fill("Mesero simulador");
  await request.getByRole("combobox").selectOption("MOBILE");
  await request.getByRole("button", { name: "Autorizar", exact: true }).click();
  await cash.getByRole("alertdialog").getByRole("button").last().click();
  await expect(waiter.getByText(/Dispositivo autorizado:/)).toBeVisible();
  await waiter.getByRole("button", { name: "Continuar", exact: true }).click();
  await waiter.locator('input[name="username"]').fill(DEMO_ACCOUNTS.staff.username);
  await waiter.locator('input[name="pin"]').fill(DEMO_ACCOUNTS.staff.pin);
  await waiter.getByRole("button", { name: "Ingresar", exact: true }).click();
  await expect(waiter.getByRole("button", { name: /Taco al pastor/ }).first()).toBeVisible();
  await cashDocument!.goto(`${DEMO_TEST_ORIGIN}/pos`);
  // Each embedded viewport is mobile-sized even on a wide desktop.
  for (const frame of [cash, waiter]) {
    await frame.getByRole("button", { name: "Mesas", exact: true }).click();
    await frame.getByRole("button", { name: "1", exact: true }).click();
  }
  await waiter.getByRole("button", { name: /Taco al pastor/ }).first().click();
  await expect(cash.getByRole("button", { name: "Abrir cuenta", exact: true })).toContainText("$25.00");
  await cash.getByRole("button", { name: "Abrir cuenta", exact: true }).click();
  await cash.getByRole("dialog", { name: /^Cuenta/ }).getByRole("button", { name: /^Cobrar \$/ }).click();
  const payment = cash.getByRole("dialog", { name: "Cobrar en efectivo", exact: true });
  await payment.getByLabel("Efectivo recibido", { exact: true }).fill("50");
  await payment.getByRole("button", { name: /^Cobrar \$/ }).click();
  await expect(cash.getByRole("dialog", { name: "Recibo", exact: true })).toBeVisible();
  await expect(waiter.getByRole("button", { name: "Abrir cuenta", exact: true })).toContainText("$0.00");

  // An independent writer models a different serverless instance. A process-local
  // SSE broker cannot deliver this change; the demo must recover through the DB.
  const pool = new Pool({ connectionString: DEMO_DATABASE_URL });
  try {
    await pool.query('UPDATE products SET name = $1 WHERE name = $2', ["Taco actualizado", "Taco al pastor"]);
    await expect(waiter.getByRole("button", { name: /Taco actualizado/ }).first()).toBeVisible();
  } finally { await pool.end(); }

  await cashDocument!.goto(`${DEMO_TEST_ORIGIN}/admin/access`);
  await cash.getByRole("tab", { name: "Dispositivos", exact: true }).click();
  await cash.getByRole("button", { name: "Revocar dispositivo Mesero simulador", exact: true }).click();
  await cash.getByRole("alertdialog").getByRole("button", { name: "Revocar acceso", exact: true }).click();
  await expect(waiter.getByRole("button", { name: "Ingresar", exact: true })).toBeVisible();
  await expect(cash.getByRole("heading", { name: "Access", exact: true })).toBeVisible();
  await page.screenshot({ path: "ci_results/demo/two-devices.png", fullPage: true });
});
