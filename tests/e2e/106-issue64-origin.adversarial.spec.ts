import { test, expect } from "@playwright/test";

test("same-origin Server Actions accept hostname case equivalence allowed by the origin policy", async ({ browser, request, baseURL }) => {
  if (!baseURL) throw new Error("The adversarial HTTP regression requires baseURL");
  const origin = new URL(baseURL);
  const context = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });

  try {
    const page = await context.newPage();
    await page.goto("/login");
    type CapturedAction = { headers: Record<string, string>; body: Buffer };
    let capture!: (action: CapturedAction) => void;
    let rejectCapture!: (error: Error) => void;
    const captured = new Promise<CapturedAction>((resolve, reject) => {
      capture = resolve;
      rejectCapture = reject;
    });
    await page.route("**/login", async route => {
      const incoming = route.request();
      if (incoming.method() !== "POST" || !incoming.headers()["next-action"]) {
        await route.continue();
        return;
      }
      const body = incoming.postDataBuffer();
      if (!body) rejectCapture(new Error("The real login Server Action had no encoded payload"));
      else capture({ headers: incoming.headers(), body });
      await route.abort();
    });

    await page.getByLabel("Correo", { exact: true }).fill(`adversarial-${Date.now()}@invalid.example`);
    await page.getByLabel("Contraseña", { exact: true }).fill("deliberately-wrong-password");
    await page.getByRole("button", { name: "Ingresar", exact: true }).click();
    const action = await captured;
    const headers = {
      "content-type": action.headers["content-type"],
      "next-action": action.headers["next-action"],
      accept: "text/x-component",
      origin: origin.origin,
      host: origin.host,
      "x-forwarded-host": origin.host,
      "x-forwarded-proto": origin.protocol.slice(0, -1),
    };

    const control = await request.post("/login", { headers, data: action.body, maxRedirects: 0 });
    expect(control.status()).toBe(200);

    const equivalentHost = `${origin.hostname.toUpperCase()}${origin.port ? `:${origin.port}` : ""}`;
    expect(equivalentHost).not.toBe(origin.host);
    const equivalent = await request.post("/login", {
      headers: { ...headers, host: equivalentHost, "x-forwarded-host": equivalentHost },
      data: action.body,
      maxRedirects: 0,
    });
    expect(equivalent.status()).toBe(200);
  } finally {
    await context.close();
  }
});

test("foreign hosts receive 421 before Next.js path-normalization redirects", async ({ request, baseURL }) => {
  if (!baseURL) throw new Error("The adversarial HTTP regression requires baseURL");
  const headers = {
    host: "foreign.invalid",
    "x-forwarded-host": "foreign.invalid",
    "x-forwarded-proto": new URL(baseURL).protocol.slice(0, -1),
  };
  const control = await request.get("/login", { headers, maxRedirects: 0 });
  expect(control.status()).toBe(421);

  for (const pathname of ["/login/", "/login//", "/api/auth/callback/credentials/"]) {
    const response = await request.get(pathname, { headers, maxRedirects: 0 });
    expect.soft(response.status(), pathname).toBe(421);
    expect.soft(response.headers().location, pathname).toBeUndefined();
  }
});
