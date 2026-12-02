import { describe, expect, it } from "vitest";
import { decodeSavingsReceipt, encodeSavingsReceipt, goalSavingsTotals, sameSavingsOperation, savingsCashDelta, savingsOperationSchema, type SavingsReceipt } from "@/lib/savings-ledger";

const receipt: SavingsReceipt = { requestId: "a3823fa4-3ef8-4baf-872b-c3d2f75c61db", type: "deposit", goalId: 2, amount: 12345, note: 'Horno / cocina "nueva"', goalName: "Horno", expenseId: null };

describe("savings operation contract", () => {
    it.each([0, -1, 1.25, NaN, Infinity, "100", null, Number.MAX_SAFE_INTEGER, {}, []])("rejects an invalid cent amount: %s", amount => {
        expect(savingsOperationSchema.safeParse({ requestId: receipt.requestId, type: "deposit", goalId: null, amount }).success).toBe(false);
    });
    it("accepts one cent, normalizes notes and rejects missing destinations or spending purposes", () => {
        expect(savingsOperationSchema.parse({ requestId: receipt.requestId.toUpperCase(), type: "deposit", amount: 1, note: " ok " })).toMatchObject({ requestId: receipt.requestId, goalId: null, amount: 1, note: "ok" });
        expect(savingsOperationSchema.safeParse({ requestId: receipt.requestId, type: "assign", amount: 1 }).success).toBe(false);
        expect(savingsOperationSchema.safeParse({ requestId: receipt.requestId, type: "spend", amount: 1, note: " " }).success).toBe(false);
        expect(savingsOperationSchema.safeParse({ requestId: receipt.requestId, type: "return", amount: 1, actorId: 3 }).success).toBe(false);
    });
    it("round-trips structured movement details, including slashes and quoted notes", () => {
        expect(decodeSavingsReceipt(encodeSavingsReceipt(receipt))).toEqual(receipt);
        expect(decodeSavingsReceipt("Ahorro del viernes")).toBeNull();
        expect(decodeSavingsReceipt(encodeSavingsReceipt(receipt).replace("/deposit/", "/return/"))).toBeNull();
        expect(decodeSavingsReceipt("comal-savings-v1/deposit/bad/{broken")).toBeNull();
    });
    it("requires identical normalized input for an idempotent retry", () => {
        const operation = savingsOperationSchema.parse({ requestId: receipt.requestId, type: receipt.type, goalId: receipt.goalId, amount: receipt.amount, note: receipt.note });
        expect(sameSavingsOperation(receipt, operation)).toBe(true);
        for (const change of [{ amount: 1 }, { goalId: null }, { note: "changed" }, { type: "return" as const }]) expect(sameSavingsOperation(receipt, { ...operation, ...change })).toBe(false);
    });
    it("conserves cash and savings according to each movement's source and destination", () => {
        expect(["deposit", "assign", "spend", "return", "release"].map(type => savingsCashDelta(type as SavingsReceipt["type"], 100))).toEqual([-100, 0, 0, 100, 0]);

    });
    it("separates reserved balances from money already spent and from money returned to the drawer", () => {
        const contributions = [
            { balanceChangeCents: BigInt(10000), operationDetails: encodeSavingsReceipt({ ...receipt, amount: 10000 }) },
            { balanceChangeCents: BigInt(-2000), operationDetails: encodeSavingsReceipt({ ...receipt, type: "spend", amount: 2000 }) },
            { balanceChangeCents: BigInt(-1000), operationDetails: encodeSavingsReceipt({ ...receipt, type: "return", amount: 1000 }) },
        ];
        expect(goalSavingsTotals(contributions)).toEqual({ balance: 7000, spent: 2000 });
    });
});
