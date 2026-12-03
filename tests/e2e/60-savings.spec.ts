import { test, expect, type Page } from "@playwright/test";
import { Pool } from "pg";
import { E2E_DATABASE_URL } from "../../playwright.config";

const pool = new Pool({ connectionString: E2E_DATABASE_URL });
let saleId: number;
let goalId: number;
let jornadaId: number;

function summary(page: Page, label: string) {
    return page.locator('[data-slot="card"]').filter({ has: page.getByText(label, { exact: true }) });
}
async function confirm(page: Page, amount: string, note?: string) {
    const dialog = page.getByRole("dialog", { name: /^(Apartar dinero|Asignar a una meta|Usar ahorro|Devolver a caja)$/ });
    await dialog.getByLabel("Monto", { exact: true }).fill(amount);
    if (note) await dialog.getByLabel("¿Para qué usarás el ahorro?").fill(note);
    await dialog.getByRole("button", { name: "Confirmar movimiento", exact: true }).click();
    await expect(dialog).toBeHidden();
}

test.beforeEach(async () => {
    await pool.query('DELETE FROM savings_goal_movement');
    await pool.query('DELETE FROM savings_goal');
    await pool.query('DELETE FROM savings_movement');
    await pool.query("DELETE FROM bill WHERE category = 'Ahorros'");
    const admin = (await pool.query("SELECT id FROM users WHERE email = 'admin@e2e.local'")).rows[0];
    let jornada = (await pool.query("SELECT id FROM jornada WHERE status = 'OPEN'")).rows[0];
    if (!jornada) jornada = (await pool.query('INSERT INTO jornada ("openedBy", "openingAmountCents", status) VALUES ($1, 50000, $2) RETURNING id', [admin.id, "OPEN"])).rows[0];
    jornadaId = jornada.id;
    saleId = (await pool.query('INSERT INTO sales ("totalCents", source_type, "placedBy", status, "jornadaId", "paidJornadaId", "collectedBy", "paidAt", payment_method) VALUES (100000, $1, $2, $3, $4, $4, $2, NOW(), $5) RETURNING id', ["VENTA_LIBRE", admin.id, "PAID", jornadaId, "CASH"])).rows[0].id;
    goalId = (await pool.query('INSERT INTO savings_goal (name, "targetAmountCents") VALUES ($1, 20000) RETURNING id', ["Horno de prueba"])).rows[0].id;
});
test.afterEach(async () => {
    await pool.query('DELETE FROM savings_goal_movement');
    await pool.query('DELETE FROM savings_goal');
    await pool.query('DELETE FROM savings_movement');
    await pool.query("DELETE FROM bill WHERE category = 'Ahorros'");
    await pool.query('DELETE FROM sales WHERE id = $1', [saleId]);
    await pool.query("UPDATE jornada SET status = 'OPEN' WHERE id = $1", [jornadaId]);
});
test.afterAll(async () => { await pool.end(); });

for (const viewport of [{ width: 1280, height: 800 }, { width: 320, height: 480 }]) {
    test(`persists linked savings transfers and expenses at ${viewport.width}px`, async ({ page }) => {
        await page.setViewportSize(viewport);
        await page.goto("/admin/savings");
        await expect(summary(page, "Total ahorrado").getByText("$0.00", { exact: true })).toBeVisible();
        await expect(page.getByText("Vista previa interactiva")).toBeHidden();
        await page.getByRole("button", { name: "Apartar dinero", exact: true }).first().click();
        await confirm(page, "100");
        await expect(summary(page, "Total ahorrado").getByText("$100.00", { exact: true })).toBeVisible();
        await page.getByRole("button", { name: "Asignar a meta", exact: true }).click();
        await page.getByRole("combobox", { name: "Seleccionar ahorro" }).click();
        await page.getByRole("option", { name: "Horno de prueba", exact: true }).click();
        await confirm(page, "40");
        await expect(summary(page, "Disponible para asignar").getByText("$60.00", { exact: true })).toBeVisible();
        const oven = page.locator('[data-slot="card"]').filter({ has: page.getByRole("heading", { name: "Horno de prueba", exact: true }) });
        await oven.getByRole("button", { name: "Usar ahorro", exact: true }).click();
        await confirm(page, "10", "Compra para el horno de prueba");
        await expect(oven.getByText("$30.00", { exact: true })).toBeVisible();
        await expect(summary(page, "Total ahorrado").getByText("$90.00", { exact: true })).toBeVisible();
        await page.getByRole("button", { name: "Devolver a caja", exact: true }).first().click();
        await confirm(page, "20");
        await expect(summary(page, "Total ahorrado").getByText("$70.00", { exact: true })).toBeVisible();
        await expect(summary(page, "Disponible para asignar").getByText("$40.00", { exact: true })).toBeVisible();
        await page.reload();
        await expect(summary(page, "Total ahorrado").getByText("$70.00", { exact: true })).toBeVisible();
        await expect(oven.getByText("$30.00", { exact: true })).toBeVisible();
        const contributions = (await pool.query('SELECT SUM("balanceChangeCents") AS total FROM savings_goal_movement WHERE "goalId" = $1', [goalId])).rows[0];
        expect(Number(contributions.total)).toBe(3000);
        const expenses = (await pool.query("SELECT * FROM bill WHERE category = 'Ahorros'")).rows;
        expect(expenses).toHaveLength(1);
        expect(Number(expenses[0].amountCents)).toBe(1000);
        expect(expenses[0].jornadaId).toBeNull();
        await page.getByRole("tab", { name: "Movimientos", exact: true }).click();
        await expect(page.getByText("Compra para el horno de prueba", { exact: true })).toBeVisible();
        await expect(page.getByText("Ahorro disponible → Horno de prueba", { exact: true })).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
        await page.screenshot({ path: `ci_results/issue46-live-movements-${viewport.width}.png` });
    });
}

test("rejects an overdraft, persists a new goal and selects goals beyond the first page", async ({ page }) => {
    for (let i = 0; i < 12; i++) await pool.query('INSERT INTO savings_goal (name, "targetAmountCents") VALUES ($1, 10000)', [`Picker goal ${i}`]);
    await page.goto("/admin/savings");
    await page.getByRole("button", { name: "Apartar dinero", exact: true }).first().click();
    await confirm(page, "100");
    await page.getByRole("button", { name: "Asignar a meta", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await page.getByRole("combobox", { name: "Seleccionar ahorro" }).click();
    await page.getByPlaceholder("Buscar meta…").fill("Horno de prueba");
    await page.getByRole("option", { name: "Horno de prueba", exact: true }).click();
    await dialog.getByLabel("Monto", { exact: true }).fill("100.01");
    await dialog.getByRole("button", { name: "Confirmar movimiento", exact: true }).click();
    await expect(dialog.getByRole("alert")).toContainText("Saldo insuficiente");
    expect((await pool.query('SELECT COUNT(*)::int AS n FROM savings_goal_movement')).rows[0].n).toBe(0);
    await dialog.getByRole("button", { name: "Cancelar", exact: true }).click();
    await page.getByRole("button", { name: "Nueva meta", exact: true }).click();
    await dialog.getByLabel("Nombre", { exact: true }).fill("Refrigerador nuevo");
    await dialog.getByLabel("Monto objetivo", { exact: true }).fill("15000");
    await dialog.getByRole("button", { name: "Crear meta", exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole("heading", { name: "Refrigerador nuevo" })).toBeVisible();
    await page.reload();
    await expect(page.getByRole("heading", { name: "Refrigerador nuevo" })).toBeVisible();
});

test("adversarial: two completed Jornada deposits must create two distinct movements", async ({ page }) => {
    await page.goto("/admin/jornada");
    for (let attempt = 0; attempt < 2; attempt++) {
        await page.getByRole("button", { name: "Registrar depósito", exact: true }).click();
        const dialog = page.getByRole("alertdialog", { name: "Depósito a ahorros" });
        await dialog.locator("#savings-deposit-amount").fill("10");
        await dialog.locator("#savings-deposit-description").fill("Two separate deposits");
        await dialog.getByRole("button", { name: "Guardar depósito", exact: true }).click();
        await expect(dialog.getByText("Depósito registrado.", { exact: true })).toBeVisible();
        await dialog.getByRole("button", { name: "Listo", exact: true }).click();
        await expect(dialog).toBeHidden();
    }
    const count = (await pool.query('SELECT COUNT(*)::int AS n FROM savings_movement')).rows[0].n;
    expect(count).toBe(2);
});

test("adversarial: Jornada must constrain descriptions or explain the server's 200-character limit", async ({ page }) => {
    await page.goto("/admin/jornada");
    await page.getByRole("button", { name: "Registrar depósito", exact: true }).click();
    const dialog = page.getByRole("alertdialog", { name: "Depósito a ahorros" });
    await dialog.locator("#savings-deposit-amount").fill("10");
    const note = dialog.locator("#savings-deposit-description");
    await note.fill("a".repeat(201));
    if ((await note.inputValue()).length <= 200) return;
    await dialog.getByRole("button", { name: "Guardar depósito", exact: true }).click();
    await expect(dialog.getByRole("alert")).toBeVisible();
    await expect(dialog.getByRole("alert")).toContainText("200");
});

test("adversarial: jumping pages inside the goal picker must not submit a cash deposit", async ({ page }) => {
    await pool.query('INSERT INTO savings_goal (name, "targetAmountCents") SELECT $1 || i, 10000 FROM generate_series(1, 130) i', ["Adversarial picker "]);
    await page.setViewportSize({ width: 320, height: 480 });
    await page.goto("/admin/savings");
    await page.getByRole("button", { name: "Apartar dinero", exact: true }).first().click();
    const deposit = page.getByRole("dialog", { name: "Apartar dinero", exact: true });
    await deposit.getByLabel("Monto", { exact: true }).fill("10");
    await page.getByRole("combobox", { name: "Seleccionar ahorro" }).click();
    const picker = page.locator('[data-slot="popover-content"]');
    await picker.getByRole("button", { name: /Seleccionar página/ }).click();
    const jump = page.getByRole("dialog", { name: "Ir a página", exact: true });
    await jump.getByLabel("Número de página").fill("2");
    const mutation = page.waitForRequest(request => request.method() === "POST" && !!request.postData()?.includes('"type":"deposit"'), { timeout: 3000 }).catch(() => null);
    await jump.getByRole("button", { name: "Ir", exact: true }).click();
    const request = await mutation;
    if (request) { const response = await request.response(); await response?.finished(); }
    const count = (await pool.query('SELECT COUNT(*)::int AS n FROM savings_movement')).rows[0].n;
    expect(count, "pagination must never record a financial operation").toBe(0);
    await expect(deposit).toBeVisible();
});

test("round 2: cancelling a funded goal releases its balance without an open jornada", async ({ page }) => {
    await page.goto("/admin/savings");
    const oven = page.locator('[data-slot="card"]').filter({ has: page.getByRole("heading", { name: "Horno de prueba", exact: true }) });
    await oven.getByRole("button", { name: "Apartar dinero", exact: true }).click();
    await confirm(page, "100");
    await expect(summary(page, "Apartado en metas").getByText("$100.00", { exact: true })).toBeVisible();
    await pool.query("UPDATE jornada SET status = 'CLOSED' WHERE id = $1", [jornadaId]);
    await page.reload();
    await oven.getByRole("button", { name: "Cancelar meta", exact: true }).click();
    const confirmation = page.getByRole("alertdialog", { name: "Cancelar meta", exact: true });
    await expect(confirmation).toContainText("$100.00");
    await confirmation.getByRole("button", { name: "Cancelar meta", exact: true }).click();
    await expect(confirmation).toBeHidden();
    await expect(page.getByRole("heading", { name: "Horno de prueba", exact: true })).toBeHidden();
    await expect(summary(page, "Disponible para asignar").getByText("$100.00", { exact: true })).toBeVisible();
    await expect(summary(page, "Total ahorrado").getByText("$100.00", { exact: true })).toBeVisible();
    expect((await pool.query('SELECT "fundingStatus" FROM savings_goal WHERE id = $1', [goalId])).rows[0].fundingStatus).toBe("CANCELLED");
    expect((await pool.query('SELECT COUNT(*)::int AS n FROM savings_movement')).rows[0].n).toBe(1);
});

test("round 3: Enter navigates picker pages without selecting a goal", async ({ page }) => {
    await pool.query('INSERT INTO savings_goal (name, "targetAmountCents") SELECT $1 || i, 10000 FROM generate_series(1, 130) i', ["Keyboard picker "]);
    await page.setViewportSize({ width: 320, height: 480 });
    await page.goto("/admin/savings");
    await page.getByRole("button", { name: "Apartar dinero", exact: true }).first().click();
    await page.getByRole("combobox", { name: "Seleccionar ahorro" }).click();
    const picker = page.locator('[data-slot="popover-content"]');
    await picker.getByRole("button", { name: /Seleccionar página/ }).click();
    const jump = page.getByRole("dialog", { name: "Ir a página", exact: true });
    await jump.getByLabel("Número de página").fill("2");
    await jump.getByLabel("Número de página").press("Enter");
    await expect(jump).toBeHidden();
    await expect(picker).toBeVisible();
    await expect(picker.getByRole("button", { name: /Seleccionar página, página actual 2 de/ })).toBeVisible();
    await expect(page.getByRole("combobox", { name: "Seleccionar ahorro" })).toContainText("Ahorro disponible");
    expect((await pool.query('SELECT COUNT(*)::int AS n FROM savings_movement')).rows[0].n).toBe(0);
});

test("round 3: an open goal dialog follows another session's spending and cancellation", async ({ page }) => {
    test.setTimeout(120000);
    await page.goto("/admin/savings");
    const oven = page.locator('[data-slot="card"]').filter({ has: page.getByRole("heading", { name: "Horno de prueba", exact: true }) });
    await oven.getByRole("button", { name: "Apartar dinero", exact: true }).click();
    await confirm(page, "100");
    await expect(oven.getByText("$100.00", { exact: true })).toBeVisible();
    await oven.getByRole("button", { name: "Usar ahorro", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Usar ahorro", exact: true });
    await expect(dialog.getByText("$100.00", { exact: true })).toBeVisible();
    const other = await page.context().newPage();
    try {
        await other.goto("/admin/savings");
        const otherGoal = other.locator('[data-slot="card"]').filter({ has: other.getByRole("heading", { name: "Horno de prueba", exact: true }) });
        await otherGoal.getByRole("button", { name: "Usar ahorro", exact: true }).click();
        await confirm(other, "20", "Gasto desde otra sesión");
        await expect(otherGoal.getByText("$80.00", { exact: true })).toBeVisible();
        await page.bringToFront();
        await expect(summary(page, "Total ahorrado").getByText("$80.00", { exact: true })).toBeVisible({ timeout: 20000 });
        await expect(dialog.getByText("$80.00", { exact: true })).toBeVisible({ timeout: 20000 });
        await other.bringToFront();
        await otherGoal.getByRole("button", { name: "Cancelar meta", exact: true }).click();
        await other.getByRole("alertdialog", { name: "Cancelar meta", exact: true }).getByRole("button", { name: "Cancelar meta", exact: true }).click();
        await expect(other.getByRole("alertdialog")).toBeHidden();
        await page.bringToFront();
        await expect(dialog.getByRole("button", { name: "Confirmar movimiento", exact: true })).toBeDisabled({ timeout: 20000 });
        await expect(dialog.getByRole("alert")).toContainText("cancelada");
    } finally { await other.close(); }
});

for (const width of [1280, 320]) {
    test(`round 4: Enter on picker pagination navigates without selecting a savings source at ${width}px`, async ({ page }) => {
        await pool.query('INSERT INTO savings_goal (name, "targetAmountCents") SELECT $1 || i, 10000 FROM generate_series(1, 12) i', ["Desktop keyboard picker "]);
        await page.setViewportSize({ width, height: width === 320 ? 480 : 800 });
        await page.goto("/admin/savings");
        await page.getByRole("button", { name: "Apartar dinero", exact: true }).first().click();
        const dialog = page.getByRole("dialog", { name: "Apartar dinero", exact: true });
        await dialog.getByLabel("Monto", { exact: true }).fill("10");
        const source = dialog.getByRole("combobox", { name: "Seleccionar ahorro" });
        await source.click();
        const picker = page.locator('[data-slot="popover-content"]');
        const next = width === 320
            ? picker.getByRole("button", { name: "Página siguiente", exact: true })
            : picker.getByRole("link", { name: "Go to next page", exact: true });
        if (width === 320) await expect(next).toBeEnabled();
        else await expect(next).toHaveAttribute("aria-disabled", "false");
        await next.focus();
        await next.press("Enter");
        await expect(picker).toBeVisible();
        if (width === 320) {
            const selector = picker.getByRole("button", { name: /Seleccionar página, página actual 2 de/ });
            await expect(selector).toBeEnabled();
            await selector.focus();
            await selector.press("Enter");
            const jump = page.getByRole("dialog", { name: "Ir a página", exact: true });
            await expect(jump).toBeVisible();
            await jump.getByRole("button", { name: "1", exact: true }).focus();
            await jump.getByRole("button", { name: "1", exact: true }).press("Enter");
            await expect(jump).toBeHidden();
            await expect(picker.getByRole("button", { name: /Seleccionar página, página actual 1 de/ })).toBeVisible();
        } else {
            await expect(picker.getByRole("link", { name: "2", exact: true })).toHaveAttribute("aria-current", "page");
            const size = picker.getByRole("combobox", { name: "Registros por página" });
            await expect(size).toBeEnabled();
            await size.focus();
            await size.press("Enter");
            const twenty = page.getByRole("option", { name: "20", exact: true });
            await expect(twenty).toBeVisible();
            await twenty.focus();
            await twenty.press("Enter");
            await expect(size).toHaveText("20");
        }
        await expect(picker).toBeVisible();
        await expect(source).toHaveText("Ahorro disponible");
        const search = picker.getByPlaceholder("Buscar meta…");
        await search.fill("Horno de prueba");
        await expect(picker.getByRole("option", { name: "Horno de prueba", exact: true })).toBeVisible();
        await search.press("End");
        await search.press("Enter");
        await expect(picker).toBeHidden();
        await expect(source).toHaveText("Horno de prueba");
        expect((await pool.query('SELECT COUNT(*)::int AS n FROM savings_movement')).rows[0].n).toBe(0);
        expect((await pool.query('SELECT COUNT(*)::int AS n FROM savings_goal_movement')).rows[0].n).toBe(0);
    });
}

test("round 5: the mobile goal picker keeps its search and available-savings option within the viewport", async ({ page }) => {
    await pool.query('INSERT INTO savings_goal (name, "targetAmountCents") SELECT $1 || i, 10000 FROM generate_series(1, 22) i', ["Mobile viewport picker "]);
    await page.setViewportSize({ width: 320, height: 480 });
    await page.goto("/admin/savings");
    await page.getByRole("button", { name: "Apartar dinero", exact: true }).first().click();
    await page.getByRole("dialog", { name: "Apartar dinero", exact: true }).evaluate(async element => {
        await Promise.all(element.getAnimations().map(animation => animation.finished));
    });
    await page.getByRole("combobox", { name: "Seleccionar ahorro" }).click();
    const picker = page.locator('[data-slot="popover-content"]');
    await expect(picker.getByRole("option", { name: "Horno de prueba", exact: true })).toHaveCount(0);
    await expect(picker.getByRole("option", { name: /Mobile viewport picker/ })).toHaveCount(10);
    await picker.evaluate(async element => {
        await Promise.all(element.getAnimations().map(animation => animation.finished));
    });
    const search = picker.getByPlaceholder("Buscar meta…");
    await expect(search).toBeInViewport();
    await expect(picker.getByRole("option", { name: "Ahorro disponible", exact: true })).toBeInViewport();
    await search.click();
    await search.fill("Horno de prueba");
    const oven = picker.getByRole("option", { name: "Horno de prueba", exact: true });
    await expect(oven).toBeInViewport();
    await oven.click();
    await expect(page.getByRole("combobox", { name: "Seleccionar ahorro" })).toHaveText("Horno de prueba");
    expect((await pool.query('SELECT COUNT(*)::int AS n FROM savings_movement')).rows[0].n).toBe(0);
});
