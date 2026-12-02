import { z } from "zod";
import { toSafeInteger } from "@/lib/scaled-values";

export const SAVINGS_PREFIX = "comal-savings-v1/";
export const MAX_SAVINGS_AMOUNT = 100_000_000_000_000;
// PostgreSQL text/jsonb cannot represent NUL or isolated UTF-16 surrogates.
// With Unicode mode, this range excludes valid surrogate pairs (e.g. emoji).
const savingsNoteSchema = z.string().max(200).refine(value => !value.includes("\0") && !/[\uD800-\uDFFF]/u.test(value), "La nota contiene caracteres inválidos.");
export const savingsOperationSchema = z.object({
    requestId: z.uuid().transform(value => value.toLowerCase()),
    type: z.enum(["deposit", "assign", "spend", "return"]),
    goalId: z.number().int().min(1).max(2_147_483_647).nullable().default(null),
    amount: z.number().int().safe().min(1).max(MAX_SAVINGS_AMOUNT),
    note: z.string().trim().pipe(savingsNoteSchema).default(""),
}).strict().superRefine((value, context) => {
    if (value.type === "assign" && value.goalId === null) context.addIssue({ code: "custom", path: ["goalId"], message: "Selecciona una meta." });
    if (value.type === "spend" && !value.note) context.addIssue({ code: "custom", path: ["note"], message: "Indica para qué se usará el ahorro." });
});

export type SavingsOperationInput = z.input<typeof savingsOperationSchema>;
export type SavingsOperation = z.output<typeof savingsOperationSchema>;
const receiptSchema = z.object({
    requestId: z.uuid().transform(value => value.toLowerCase()), type: z.enum(["deposit", "assign", "spend", "return", "release"]),
    goalId: z.number().int().positive().max(2_147_483_647).nullable(),
    amount: z.number().int().safe().positive(),
    note: savingsNoteSchema, goalName: z.string().max(80).nullable(),
    expenseId: z.number().int().positive().nullable(),
}).strict();
export type SavingsReceipt = z.infer<typeof receiptSchema>;
export type SavingsOperationType = SavingsReceipt["type"];
export const SAVINGS_OPERATION_TYPES = ["deposit", "assign", "spend", "return", "release"] as const;

export function savingsReceiptPrefix(type: SavingsOperationType, requestId = "") {
    return `${SAVINGS_PREFIX}${type}/${requestId}${requestId ? "/" : ""}`;
}
export function encodeSavingsReceipt(receipt: SavingsReceipt): string {
    const valid = receiptSchema.parse(receipt);
    return savingsReceiptPrefix(valid.type, valid.requestId) + JSON.stringify(valid);
}
export function decodeSavingsReceipt(value: string | null | undefined): SavingsReceipt | null {
    if (!value?.startsWith(SAVINGS_PREFIX)) return null;
    const parts = value.slice(SAVINGS_PREFIX.length).split("/");
    const type = parts.shift();
    const requestId = parts.shift();
    try {
        const parsed = receiptSchema.safeParse(JSON.parse(parts.join("/")));
        return parsed.success && parsed.data.type === type && parsed.data.requestId === requestId ? parsed.data : null;
    } catch { return null; }
}
export function sameSavingsOperation(receipt: SavingsReceipt, operation: SavingsOperation) {
    return receipt.requestId === operation.requestId && receipt.type === operation.type && receipt.goalId === operation.goalId && receipt.amount === operation.amount && receipt.note === operation.note;
}

export function goalSavingsTotals(movements: ReadonlyArray<{ balanceChangeCents: bigint; operationDetails: string | null }>) {
    let balance = BigInt(0);
    let spent = BigInt(0);
    for (const movement of movements) {
        const receipt = decodeSavingsReceipt(movement.operationDetails);
        balance += movement.balanceChangeCents;
        if (receipt?.type === "spend") spent -= movement.balanceChangeCents;
    }
    return { balance: toSafeInteger(balance), spent: toSafeInteger(spent) };
}

export function savingsCashDelta(type: SavingsOperationType, amount: number): number {
    return type === "deposit" ? -amount : type === "return" ? amount : 0;
}
