import { test, expect, type APIRequestContext } from "@playwright/test";
import { Client } from "pg";
import { confirmAccessChange } from "../helpers/e2e-confirmation";

const email = "owner@installation.test";
const password = "installation-owner-password";
const secret = "installation-e2e-setup-secret-0123456789";
async function callback(request: APIRequestContext, base: string, callbackUrl = "/pos") {
  const csrf = await request.get(`${base}/api/auth/csrf`);
  expect(csrf.status()).toBe(200);
  const { csrfToken } = await csrf.json();
  return request.post(`${base}/api/auth/callback/credentials`, {
    form: { csrfToken, authMode: "OWNER_PASSWORD", email, password, callbackUrl }, maxRedirects: 0,
  });
}

test.describe.serial("isolated deployment lifecycle", () => {
  test("pending configuration stays diagnostic and blocks callbacks and operations", async ({ page, request }) => {
    for (const port of [3211, 3212, 3216, 3217]) {
      await page.goto(`http://localhost:${port}/login`);
      await expect(page.getByRole("heading", { name: "Configuración pendiente" })).toBeVisible();
      await expect(page.locator("form")).toHaveCount(0);
      expect((await request.get(`http://localhost:${port}/api/auth/session`)).status()).toBe(503);
      expect((await request.post(`http://localhost:${port}/api/auth/callback/credentials`, { form: { email, password } })).status()).toBe(503);
      expect((await request.get(`http://localhost:${port}/pos`)).status()).toBe(503);
      expect(await page.content()).not.toContain(secret);
    }
  });
  test("offers only setup, creates the owner, and logs in through a server action", async ({ page }) => {
    await page.goto("/login");
    await expect(page.getByRole("heading", { name: "Primera instalación" })).toBeVisible();
    await expect(page.getByRole("tab")).toHaveCount(0);
    await page.getByLabel("Nombre del propietario").fill("Installation Owner");
    await page.getByLabel("Correo", { exact: true }).fill(email);
    await page.locator('input[name="password"]').fill(password);
    await page.getByLabel("Confirmar contraseña").fill(password);
    await page.getByLabel("Clave de instalación").fill(secret);
    await page.getByRole("button", { name: "Crear propietario" }).click();
    await expect(page.getByRole("tab", { name: "Propietario" })).toBeVisible();
    await page.getByLabel("Correo", { exact: true }).fill(email);
    await page.locator('input[name="password"]').fill(password);
    await page.getByRole("button", { name: "Ingresar" }).click();
    await expect(page).toHaveURL(/\/pos$/);
    const session = (await page.context().cookies()).find(cookie => cookie.name === "authjs.session-token");
    expect(session).toMatchObject({ httpOnly: true, secure: false, domain: "localhost", sameSite: "Lax" });
    expect((await page.request.get("/pos")).headers()["strict-transport-security"]).toBeUndefined();
  });
  test("catch-all session, CSRF and real callbacks work and confine redirects", async ({ request }) => {
    const response = await callback(request, "http://localhost:3210", "https://foreign.example/steal");
    expect(response.status()).toBe(302);
    expect(response.headers().location).toBe("http://localhost:3210/login");
    expect(response.headers()["set-cookie"]).not.toMatch(/;\s*Domain=/i);
    expect((await (await request.get("/api/auth/session")).json()).user.email).toBe(email);
  });
  test("domain changes retain the installation and require a new browser login", async ({ page }) => {
    await page.goto("http://127.0.0.1:3213/login");
    await expect(page.getByRole("tab", { name: "Propietario" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Primera instalación" })).toHaveCount(0);
    expect(await (await page.request.get("http://127.0.0.1:3213/api/auth/session")).json()).toBeNull();
    expect((await callback(page.request, "http://127.0.0.1:3213")).headers().location).toBe("http://127.0.0.1:3213/pos");
    expect((await (await page.request.get("http://127.0.0.1:3213/api/auth/session")).json()).user.email).toBe(email);
  });
  test("original foreign and contradictory headers fail 421 without redirects", async ({ request }) => {
    const invalidHeaders: Record<string, string>[] = [{ host: "foreign.example" }, { "x-forwarded-host": "foreign.example" }, { "x-forwarded-proto": "https,http" }, { host: "localhost:3210,foreign.example" }];
    for (const headers of invalidHeaders) {
      const response = await request.get("/api/auth/session", { headers, maxRedirects: 0 });
      expect(response.status()).toBe(421);
      expect(response.headers().location).toBeUndefined();
    }
  });
  test("TLS proxy issues secure host-only session and terminal request cookies", async ({ page, context, browser }) => {
    const response = await callback(page.request, "https://localhost:3214");
    expect(response.headers().location).toBe("https://localhost:3214/pos");
    expect(response.headers()["strict-transport-security"]).toContain("max-age=");
    expect(response.headers()["set-cookie"]).not.toMatch(/;\s*Domain=/i);
    expect((await context.cookies()).find(cookie => cookie.name === "__Secure-authjs.session-token")).toMatchObject({ httpOnly: true, secure: true, domain: "localhost" });
    await context.clearCookies();
    await page.goto("https://localhost:3214/login");
    await page.getByRole("tab", { name: "Dispositivo fijo" }).click();
    await page.getByRole("button", { name: /autorizar|autorización|solicitar/i }).click();
    await page.getByRole("button", { name: "Solicitar acceso", exact: true }).click();
    await expect.poll(async () => (await context.cookies()).find(cookie => cookie.name === "comal_terminal_request")).toMatchObject({ httpOnly: true, secure: true, sameSite: "Strict", domain: "localhost" });
    const owner = await browser.newContext({ ignoreHTTPSErrors: true });
    try {
      await callback(owner.request, "https://localhost:3214");
      const admin = await owner.newPage();
      await admin.goto("https://localhost:3214/admin/access");
      await admin.getByRole("tab", { name: "Dispositivos", exact: true }).click();
      const pending = admin.getByRole("listitem").filter({ has: admin.getByRole("button", { name: "Autorizar", exact: true }) }).last();
      await pending.getByLabel("Nombre del dispositivo", { exact: true }).fill("TLS counter");
      await pending.getByRole("button", { name: "Autorizar", exact: true }).click();
      await confirmAccessChange(admin);
      await expect(page.getByText(/Dispositivo autorizado:/)).toBeVisible({ timeout: 20_000 });
      expect((await context.cookies()).find(cookie => cookie.name === "comal_terminal")).toMatchObject({ httpOnly: true, secure: true, sameSite: "Strict", domain: "localhost" });
    } finally { await owner.close(); }
  });
  test("pending migrations stop an existing session and keep diagnostics available", async ({ request, page }) => {
    await callback(request, "http://localhost:3210");
    const { csrfToken } = await (await request.get("/api/auth/csrf")).json();
    expect((await request.post("/api/auth/session", { form: { csrfToken } })).status()).toBe(200);
    const client = new Client({ connectionString: process.env.INSTALLATION_DATABASE_URL });
    await client.connect();
    try {
      await client.query('UPDATE "_prisma_migrations" SET finished_at = NULL WHERE migration_name = $1', ["20261126120100_cash_handovers"]);
      expect((await request.get("/pos")).status()).toBe(503);
      expect((await request.get("/api/auth/session")).status()).toBe(503);
      expect((await request.post("/api/auth/session", { form: { csrfToken } })).status()).toBe(503);
      expect((await request.head("/login")).status()).toBe(200);
      await page.goto("/login");
      await expect(page.getByRole("heading", { name: "Configuración pendiente" })).toBeVisible();
    } finally {
      await client.query('UPDATE "_prisma_migrations" SET finished_at = NOW() WHERE migration_name = $1', ["20261126120100_cash_handovers"]);
      await client.end();
    }
  });
});
