import { expect } from "@playwright/test";
import {
  test, terminal, selectCustomer, addProduct, sendToDebt, startDebt, debtSummary,
} from "../helpers/pos-browser";

test("three terminals immediately update open debt confirmations through SSE", async ({ page, browser, scenario }) => {
  test.setTimeout(180_000);
  const desktop = await terminal(browser, { width: 1280, height: 800 });
  const mobile = await terminal(browser, { width: 360, height: 640 });
  try {
    await selectCustomer(page, scenario);
    await addProduct(page, scenario);
    await sendToDebt(page, scenario);

    const desktopSummary = await debtSummary(desktop.page, scenario);
    await desktopSummary.getByRole("button", { name: "Ingresar efectivo", exact: true }).click();
    const cash = desktop.page.getByRole("dialog", { name: "Cobrar en efectivo", exact: true });
    await cash.getByLabel("Efectivo recibido", { exact: true }).fill("25");
    await expect(cash.getByRole("button", { name: "Confirmar y cerrar", exact: true })).toBeEnabled();

    const mobileSummary = await debtSummary(mobile.page, scenario);
    await mobileSummary.getByRole("combobox").click();
    await mobile.page.getByRole("option", { name: "Transferencia", exact: true }).click();
    await mobileSummary.getByRole("button", { name: "Confirmar transferencia", exact: true }).click();
    const transfer = mobile.page.getByRole("dialog", { name: "Confirmar transferencia recibida", exact: true });
    await expect(transfer.getByRole("button", { name: "Confirmar transferencia recibida", exact: true })).toBeEnabled();

    const navigations: string[] = [];
    for (const viewer of [desktop.page, mobile.page]) {
      viewer.on("request", request => {
        if (request.isNavigationRequest()) navigations.push(request.url());
      });
    }

    // Real POS writes publish SSE; no SQL updates, reloads or visibility tricks
    // drive the two already-open payment dialogs.
    await selectCustomer(page, scenario);
    await addProduct(page, scenario);
    await (await startDebt(page)).click();
    await expect.poll(async () => (await scenario.pool.query(
      'SELECT "currentBalanceCents"::text AS balance FROM customer WHERE id=$1', [scenario.customer],
    )).rows[0].balance).toBe("5000");
    await expect(cash.getByText("Total a cobrar: $50.00", { exact: true })).toBeVisible({ timeout: 2000 });
    await expect(cash.getByLabel("Efectivo recibido", { exact: true })).toHaveValue("");
    await expect(cash.getByRole("alert")).toContainText("La deuda cambió en otra terminal");
    await expect(cash.getByRole("button", { name: "Confirmar y cerrar", exact: true })).toBeDisabled();
    await expect(transfer).toBeHidden({ timeout: 2000 });
    await expect(mobileSummary).toContainText("$50.00");
    await expect(mobileSummary.getByRole("alert")).toContainText("La deuda cambió en otra terminal");

    // A collection from the third terminal invalidates both remaining dialogs.
    const writerSummary = await debtSummary(page, scenario);
    await writerSummary.getByRole("button", { name: "Ingresar efectivo", exact: true }).click();
    const writerCash = page.getByRole("dialog", { name: "Cobrar en efectivo", exact: true });
    await writerCash.getByLabel("Efectivo recibido", { exact: true }).fill("50");
    await writerCash.getByRole("button", { name: "Confirmar y cerrar", exact: true }).click();
    await expect.poll(async () => (await scenario.pool.query(
      'SELECT "currentBalanceCents"::text AS balance FROM customer WHERE id=$1', [scenario.customer],
    )).rows[0].balance).toBe("0");
    for (const dialog of [cash, mobileSummary]) {
      // An already-dismissed row and an open, updated, disabled confirmation
      // are both safe. The paginated list can finish refreshing afterward.
      await expect.poll(() => dialog.evaluateAll(elements => {
        if (!elements.length) return true;
        const root = elements[0];
        const alert = root.querySelector('[role="alert"]')?.textContent ?? "";
        const confirm = Array.from(root.querySelectorAll("button")).find(button =>
          button.textContent === "Confirmar y cerrar" || button.textContent === "Confirmar transferencia");
        return alert.includes("ya no tiene cuentas pendientes") && confirm?.disabled === true;
      }), { timeout: 2000 }).toBe(true);
    }
    await expect(cash).toBeHidden();
    await expect(mobileSummary).toBeHidden();
    for (const viewer of [desktop.page, mobile.page]) {
      await expect(viewer.getByRole("row").filter({ has: viewer.getByText(scenario.name, { exact: true }) })).toHaveCount(0);
    }
    expect(navigations).toEqual([]);

    const balances = (await scenario.pool.query(
      'SELECT "currentBalanceCents"::text AS balance FROM customer WHERE id=$1', [scenario.customer],
    )).rows[0];
    expect(balances.balance).toBe("0");
    const collected = (await scenario.pool.query(
      'SELECT count(*)::int AS notes, sum(d."amountCents")::text AS amount, count(DISTINCT s."receiptCollectionId")::int AS collections FROM debtors d JOIN sales s ON s.id=d."saleID" WHERE d."customerID"=$1 AND d.status=\'PAID\'',
      [scenario.customer],
    )).rows[0];
    expect(collected).toEqual({ notes: 2, amount: "5000", collections: 1 });
  } finally {
    await desktop.context.close();
    await mobile.context.close();
  }
});
