import { test, viewports, addProduct, checkout, isMobile, actionRequest, selectCustomer } from "../helpers/pos-browser";
import { expect } from "@playwright/test";
import net from "node:net";

const receiptStyleSignature = (root: Element) => [root, ...root.querySelectorAll("h1, p, li, span")].map(element => {
    const css = getComputedStyle(element);
    return {
        fontFamily: css.fontFamily, fontSize: css.fontSize, fontWeight: css.fontWeight,
        lineHeight: css.lineHeight, color: css.color, backgroundColor: css.backgroundColor,
        textAlign: css.textAlign, padding: css.padding, whiteSpace: css.whiteSpace,
    };
});

test.describe.configure({ timeout: 120_000 });

test("browser test print honors an unsaved paper-width selection", { tag: "@desktop-only" }, async ({ page }) => {
    await page.addInitScript(() => {
        localStorage.setItem("device-settings", JSON.stringify({ state: {
            receiptPrintMode: "browser", receiptPaperWidth: "80mm", autoPrintReceipt: false,
        }, version: 0 }));
        window.print = () => {};
    });
    await page.goto("/admin/settings");
    await page.getByRole("tab", { name: "Dispositivo" }).click();
    await page.locator("#deviceReceiptPaperWidth").click();
    await page.getByRole("option", { name: "58 mm", exact: true }).click();
    await page.getByRole("button", { name: "Probar impresión en navegador", exact: true }).click();
    await expect(page.locator("#pos-print-receipt")).toHaveAttribute("data-paper-width", "58mm");
    await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem("device-settings")!).state.receiptPaperWidth)).toBe("80mm");
});

test("browser test print reports a thrown print error and allows dismissal", { tag: "@desktop-only" }, async ({ page }) => {
    await page.addInitScript(() => {
        window.print = () => { throw new Error("Print service unavailable"); };
    });
    await page.goto("/admin/settings");
    await page.getByRole("tab", { name: "Dispositivo" }).click();
    await page.getByRole("button", { name: "Probar impresión en navegador", exact: true }).click();
    const error = page.getByRole("dialog", { name: "No se pudo imprimir", exact: true });
    await expect(error).toBeVisible();
    await expect(error).toContainText("No se pudo abrir la impresión del navegador.");
    await expect(page.locator("#pos-print-receipt")).toHaveCount(0);
    await error.getByRole("button", { name: "Cerrar", exact: true }).click();
    await expect(error).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Probar impresión en navegador", exact: true })).toBeEnabled();
});

for (const viewport of viewports) {
  for (const paperWidth of ["58mm", "80mm"] as const) {
    test(`receipt pre-check, paid dialog and repeated printing ${viewport.width}px ${paperWidth}`, { tag: "@desktop-only" }, async ({ page, scenario }) => {
        await page.setViewportSize(viewport);
        await page.addInitScript((paperWidth) => {
            localStorage.setItem("device-settings", JSON.stringify({ state: {
                deviceName: "Caja de prueba", receiptPrintMode: "browser",
                autoPrintReceipt: true, receiptPaperWidth: paperWidth,
            }, version: 0 }));
            // Hold the print preview open until the test inspects its real DOM/CSS.
            window.print = () => {};
        }, paperWidth);
        await page.goto("/pos");
        await addProduct(page, scenario, 30_000);
        if (isMobile(page)) await page.getByRole("button", { name: "Abrir cuenta", exact: true }).click();
        else await page.getByRole("button", { name: /Cerrar cuenta/ }).click();
        const precheckButton = page.getByRole("button", { name: "Imprimir pre-cuenta", exact: true });
        await expect(precheckButton).toHaveText("");
        await precheckButton.click();
        const receipt = page.locator("#pos-print-receipt");
        await expect(receipt).toContainText("No es comprobante de pago");
        await expect(receipt).toContainText("PRE-RECIBO · CUENTA PENDIENTE DE PAGO");
        await expect(receipt).toContainText("Referencia de cuenta:");
        await expect(receipt).not.toContainText("Folio:");
        await expect(receipt).toContainText(scenario.productName);
        await expect(receipt).toHaveAttribute("data-paper-width", paperWidth);
        await page.emulateMedia({ media: "print" });
        await expect(receipt).toBeVisible();
        expect((await receipt.boundingBox())!.width).toBeLessThanOrEqual(paperWidth === "58mm" ? 220 : 303);
        await expect(page.locator("main")).not.toBeVisible();
        const pdf = await page.pdf({ preferCSSPageSize: true });
        const mediaBox = pdf.toString("latin1").match(/\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)/);
        expect(mediaBox, "Chromium must honor the configured thermal paper size").not.toBeNull();
        expect(Number(mediaBox![1])).toBeCloseTo(parseInt(paperWidth) / 25.4 * 72, 0);
        expect(Number(mediaBox![2])).toBeCloseTo(297 / 25.4 * 72, 0);
        await page.emulateMedia({ media: "screen" });
        await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
        await expect(receipt).toHaveCount(0);
        await page.keyboard.press("Escape");

        const confirm = await checkout(page);
        await expect(page.getByRole("checkbox", { name: "Impresión de recibo", exact: true })).toBeChecked();
        const settled = page.waitForResponse(response => actionRequest(response.request()) &&
            (response.request().postData() ?? "").includes('"CASH"'), { timeout: 60_000 });
        await confirm.click();
        await settled;
        const paidDialog = page.getByRole("dialog", { name: "Recibo", exact: true });
        await expect(paidDialog).toBeVisible({ timeout: 30_000 });
        await expect(paidDialog).toContainText("Método de pago");
        await expect(paidDialog).not.toContainText("PRE-RECIBO");
        const collection = (await scenario.pool.query<{ receiptCollectionId: string }>(
            'SELECT "receiptCollectionId" FROM sales WHERE "jornadaId"=$1 AND status=\'PAID\'', [scenario.jornada],
        )).rows[0].receiptCollectionId;
        await expect(paidDialog).toContainText(`Folio: R-${collection}`);
        await expect(page.getByText("Último cobro:", { exact: true })).toHaveCount(0);
        await expect(receipt).toHaveCount(0);
        const preview = paidDialog.getByLabel("Vista previa del recibo", { exact: true });
        const previewStyles = await preview.evaluate(receiptStyleSignature);
        const previewText = await preview.textContent();
        await paidDialog.getByRole("button", { name: "Imprimir", exact: true }).click();
        await expect(receipt).toContainText("Método de pago", { timeout: 30_000 });
        await expect(receipt).not.toContainText("No es comprobante de pago");
        await expect(receipt).toContainText("Caja de prueba");
        await expect(receipt).toContainText("$25.00");
        const folio = `R-${collection}`;
        await expect(receipt.locator("p").filter({ hasText: /^Folio:/ })).toHaveText(`Folio: ${folio}`);
        await page.emulateMedia({ media: "print" });
        expect(await receipt.evaluate(receiptStyleSignature)).toEqual(previewStyles);
        expect(await receipt.textContent()).toBe(previewText);
        await page.emulateMedia({ media: "screen" });
        await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
        await expect(receipt).toHaveCount(0);
        await expect(paidDialog).toBeVisible();
        await paidDialog.getByRole("button", { name: "Imprimir", exact: true }).click();
        await expect(receipt).toContainText(`Folio: ${folio}`);
        await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
        await expect(receipt).toHaveCount(0);
        await paidDialog.getByRole("button", { name: "Cerrar", exact: true }).click();
        await expect(page.getByRole("dialog")).toHaveCount(0);
    });
  }
}

for (const viewport of viewports) {
  test(`transfer checkout allows opting in to receipt printing ${viewport.width}px`, { tag: "@desktop-only" }, async ({ page, scenario }) => {
    await page.setViewportSize(viewport);
    await page.addInitScript(() => {
        localStorage.setItem("device-settings", JSON.stringify({ state: {
            receiptPrintMode: "browser", autoPrintReceipt: false, receiptPaperWidth: "80mm",
        }, version: 0 }));
        window.print = () => {};
    });
    await page.goto("/pos");
    await addProduct(page, scenario, 30_000);
    if (isMobile(page)) await page.getByRole("button", { name: "Abrir cuenta", exact: true }).click();
    else await page.getByRole("button", { name: /Cerrar cuenta/ }).click();
    const summary = page.getByRole("dialog");
    await summary.getByRole("button", { name: "Transferencia", exact: true }).click();
    const checkbox = summary.getByRole("checkbox", { name: "Impresión de recibo", exact: true });
    await expect(checkbox).toBeChecked();
    await summary.getByRole("button", { name: isMobile(page) ? /^Cobrar \$/ : "Confirmar y Cerrar", exact: !isMobile(page) }).click();
    const transfer = page.getByRole("dialog", { name: "Confirmar transferencia recibida", exact: true });
    const settled = page.waitForResponse(response => actionRequest(response.request()) &&
        (response.request().postData() ?? "").includes('"TRANSFER"'), { timeout: 60_000 });
    await transfer.getByRole("button", { name: "Confirmar transferencia recibida", exact: true }).click();
    await settled;
    const paidDialog = page.getByRole("dialog", { name: "Recibo", exact: true });
    await expect(paidDialog).toBeVisible({ timeout: 30_000 });
    await paidDialog.getByRole("button", { name: "Imprimir", exact: true }).click();
    const receipt = page.locator("#pos-print-receipt");
    await expect(receipt).toContainText("Transferencia", { timeout: 30_000 });
    await expect(receipt).not.toContainText("Cambio");
    await expect(receipt).not.toContainText("Recibido");
    await page.evaluate(() => window.dispatchEvent(new Event("afterprint")));
    await expect(receipt).toHaveCount(0);
    await paidDialog.getByRole("button", { name: "Cerrar", exact: true }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });
}

test("network retry preserves the initial drawer request and reprinting never kicks again", { tag: "@desktop-only" }, async ({ page, scenario }) => {
    const payloads: Buffer[] = [];
    const sockets = new Set<net.Socket>();
    const server = net.createServer(socket => {
        sockets.add(socket);
        const chunks: Buffer[] = [];
        socket.on("data", chunk => chunks.push(Buffer.from(chunk)));
        socket.on("end", () => { payloads.push(Buffer.concat(chunks)); socket.end(); });
        socket.on("close", () => sockets.delete(socket));
    });
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const port = (server.address() as net.AddressInfo).port;
    const config: Record<string, string> = {
        PRINTER_NETWORK_ENABLED: "true", PRINTER_NETWORK_HOST: "127.0.0.1",
        PRINTER_NETWORK_PORT: String(port), PRINTER_NETWORK_DRAWER_ON_CASH: "true",
    };
    const previous = (await scenario.pool.query("SELECT key,value FROM setting WHERE key=ANY($1::text[])", [Object.keys(config)])).rows;
    try {
        for (const [key, value] of Object.entries(config)) {
            await scenario.pool.query('INSERT INTO setting (key,value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value', [key, value]);
        }
        await page.addInitScript(() => localStorage.setItem("device-settings", JSON.stringify({ state: {
            receiptPrintMode: "network", autoPrintReceipt: true, receiptPaperWidth: "80mm", deviceName: "Caja red",
        }, version: 0 })));
        let blocked = false;
        await page.route("**/*", route => {
            const request = route.request();
            if (!blocked && actionRequest(request) && (request.postData() ?? "").includes('"kind":"RECEIPT"')) {
                blocked = true;
                return route.abort("failed");
            }
            return route.continue();
        });
        await page.goto("/pos");
        await addProduct(page, scenario, 30_000);
        await (await checkout(page)).click();
        const paidDialog = page.getByRole("dialog", { name: "Recibo", exact: true });
        await expect(paidDialog).toBeVisible({ timeout: 30_000 });
        await paidDialog.getByRole("button", { name: "Imprimir", exact: true }).click();
        await expect(paidDialog.getByRole("alert")).toBeVisible({ timeout: 30_000 });
        expect(blocked).toBe(true);
        expect(payloads).toHaveLength(0);
        const claims = await scenario.pool.query('SELECT count(*)::int AS n FROM sales WHERE "jornadaId"=$1 AND "receiptDrawerClaimedAt" IS NOT NULL', [scenario.jornada]);
        expect(claims.rows[0].n).toBe(0);
        await paidDialog.getByRole("button", { name: "Imprimir", exact: true }).click();
        await expect.poll(() => payloads.length).toBe(1);
        const kick = Buffer.from([0x1b, 0x70, 0x00, 0x19, 0xfa]);
        expect(payloads[0].includes(kick), "Retrying a request that never reached the server must still open the drawer").toBe(true);
        await paidDialog.getByRole("button", { name: "Imprimir", exact: true }).click();
        await expect.poll(() => payloads.length).toBe(2);
        expect(payloads[1].includes(kick)).toBe(false);
        await paidDialog.getByRole("button", { name: "Cerrar", exact: true }).click();
    } finally {
        await page.unrouteAll({ behavior: "wait" });
        await scenario.pool.query("DELETE FROM setting WHERE key=ANY($1::text[])", [Object.keys(config)]);
        for (const row of previous) await scenario.pool.query("INSERT INTO setting (key,value) VALUES ($1,$2)", [row.key, row.value]);
        for (const socket of sockets) socket.destroy();
        await new Promise<void>(resolve => server.close(() => resolve()));
    }
});

for (const viewport of viewports) {
  test(`unchecked receipt option skips the paid dialog ${viewport.width}px`, { tag: "@desktop-only" }, async ({ page, scenario }) => {
    await page.setViewportSize(viewport);
    await page.goto("/pos");
    await addProduct(page, scenario, 30_000);
    const confirm = await checkout(page);
    const checkbox = page.getByRole("checkbox", { name: "Impresión de recibo", exact: true });
    await expect(checkbox).toBeChecked();
    await checkbox.uncheck();
    await confirm.click();
    await expect.poll(async () => (await scenario.pool.query('SELECT count(*)::int AS n FROM sales WHERE "jornadaId"=$1 AND status=\'PAID\'', [scenario.jornada])).rows[0].n, { timeout: 30_000 }).toBe(1);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.getByText("Último cobro:", { exact: true })).toHaveCount(0);
  });

  test(`long paid receipt scrolls while its actions remain visible ${viewport.width}px`, { tag: "@desktop-only" }, async ({ page, scenario }) => {
    await page.setViewportSize(viewport);
    const products = (await scenario.pool.query<{ id: number }>('INSERT INTO products (name,"priceCents") SELECT $1 || n, 2500 FROM generate_series(1,35) AS n RETURNING id', [`Receipt ${viewport.width} item `])).rows.map(row => row.id);
    const sale = (await scenario.pool.query<{ id: number }>('INSERT INTO sales ("totalCents",source_type,"customerID","placedBy","jornadaId",status) VALUES (87500,$1,$2,$3,$4,\'UNPAID\') RETURNING id', [`CL- ${scenario.customer}`, scenario.customer, scenario.owner, scenario.jornada])).rows[0].id;
    try {
      await scenario.pool.query('INSERT INTO sale_items ("saleID","productID",quantity,"unitPriceCents","subtotalCents") SELECT $1,id,1,2500,2500 FROM unnest($2::int[]) AS id', [sale, products]);
      await selectCustomer(page, scenario);
      if (isMobile(page)) {
        await page.getByRole("button", { name: "Abrir cuenta", exact: true }).click();
        await page.getByRole("dialog").getByRole("button", { name: /^Cobrar \$/ }).click();
      } else {
        await page.getByRole("button", { name: /Cerrar cuenta/ }).click();
      }
      const cash = page.getByRole("dialog");
      await cash.getByLabel("Efectivo recibido", { exact: true }).fill("875");
      await cash.getByRole("button", { name: isMobile(page) ? /^Cobrar \$/ : "Confirmar y Cerrar", exact: !isMobile(page) }).click();
      const receipt = page.getByRole("dialog", { name: "Recibo", exact: true });
      await expect(receipt).toBeVisible({ timeout: 30_000 });
      const scroll = receipt.getByTestId("receipt-preview-scroll");
      expect(await scroll.evaluate(element => element.scrollHeight > element.clientHeight)).toBe(true);
      if (isMobile(page)) expect(await scroll.evaluate(element => element.scrollWidth > element.clientWidth)).toBe(true);
      expect((await receipt.boundingBox())!.height).toBeLessThanOrEqual(viewport.height * 0.9 + 2);
      await expect(receipt.getByRole("button", { name: "Imprimir", exact: true })).toBeInViewport({ ratio: 1 });
      await expect(receipt.getByRole("button", { name: "Cerrar", exact: true })).toBeInViewport({ ratio: 1 });
      await scroll.evaluate(element => { element.scrollTop = element.scrollHeight; });
      expect(await scroll.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
      await receipt.getByRole("button", { name: "Cerrar", exact: true }).click();
    } finally {
      await scenario.pool.query('DELETE FROM sale_items WHERE "saleID"=$1', [sale]);
      await scenario.pool.query('DELETE FROM sales WHERE id=$1', [sale]);
      await scenario.pool.query('DELETE FROM products WHERE id=ANY($1::int[])', [products]);
    }
  });
}

for (const viewport of [{ width: 1280, height: 800 }, { width: 1440, height: 900 }]) {
  test(`desktop product and account panels share their bottom edge ${viewport.width}px`, { tag: "@desktop-only" }, async ({ page, scenario }) => {
    void scenario;
    await page.setViewportSize(viewport);
    await page.goto("/pos");
    const catalog = page.getByTestId("pos-product-catalog");
    const account = page.getByTestId("pos-account-products");
    await expect(catalog).toBeVisible();
    await expect(account).toBeVisible();
    const left = (await catalog.boundingBox())!;
    const right = (await account.boundingBox())!;
    expect(left.height).toBeGreaterThan(150);
    expect(Math.abs(left.y + left.height - right.y - right.height)).toBeLessThanOrEqual(1);
    expect(left.y + left.height).toBeLessThanOrEqual(viewport.height);
  });
}
