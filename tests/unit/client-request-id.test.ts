import { afterEach, expect, it, vi } from "vitest";
import { createRequestId } from "@/lib/client-request-id";

afterEach(() => vi.unstubAllGlobals());
it("creates distinct valid v4 request IDs on LAN HTTP without crypto.randomUUID", () => {
    const getRandomValues = crypto.getRandomValues.bind(crypto);
    vi.stubGlobal("crypto", { getRandomValues });
    const ids = Array.from({ length: 100 }, createRequestId);
    expect(new Set(ids).size).toBe(100);
    for (const id of ids) expect(id).toMatch(/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/);
});
