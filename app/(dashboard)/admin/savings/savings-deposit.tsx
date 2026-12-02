"use client";

import { useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { createRequestId } from "@/lib/client-request-id";
import { saveMovement } from "@/lib/actions/savings";
import { parseCents } from "@/lib/scaled-values";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export default function SavingsDeposit({ jornadaOpen }: { jornadaOpen: boolean }) {
    const router = useRouter();
    const [pending, setPending] = useState(false);
    const pendingRef = useRef(false);
    const requestId = useRef<string | null>(null);
    const [message, setMessage] = useState("");
    async function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (pendingRef.current) return;
        const form = event.currentTarget;
        const values = new FormData(form);
        const amount = parseCents(String(values.get("amount") ?? ""));
        if (amount === null || amount <= 0) { setMessage("Monto inválido."); return; }
        requestId.current ??= createRequestId();
        pendingRef.current = true;
        setPending(true);
        try {
            const result = await saveMovement(amount, "DEPOSIT", String(values.get("note") ?? ""), requestId.current);
            if (!result.success) { setMessage(result.error === "NO_OPEN_JORNADA" ? "Necesitas una jornada abierta." : result.error); return; }
            requestId.current = null;
            form.reset();
            setMessage("Dinero apartado en el ahorro disponible.");
            router.refresh();
        } catch { setMessage("No se pudo confirmar el depósito. Reintenta para comprobar el mismo registro."); }
        finally { pendingRef.current = false; setPending(false); }
    }
    return <Card className="gap-4 p-4 sm:p-6">
        <h1 className="text-lg font-semibold">Apartar dinero</h1>
        <p className="text-sm text-muted-foreground">El depósito sale de caja y entra al ahorro disponible. El saldo y las metas solo los ve el propietario.</p>
        {!jornadaOpen && <p className="text-sm text-muted-foreground">Abre una jornada para apartar dinero.</p>}
        <form onSubmit={submit}><fieldset disabled={pending || !jornadaOpen} className="space-y-4">
            <div className="space-y-2"><Label htmlFor="deposit-amount">Monto</Label><Input id="deposit-amount" name="amount" placeholder="0.00" inputMode="decimal" required /></div>
            <div className="space-y-2"><Label htmlFor="deposit-note">Nota (opcional)</Label><Input id="deposit-note" name="note" maxLength={200} /></div>
            <Button type="submit">{pending ? "Guardando…" : "Apartar dinero"}</Button>
        </fieldset></form>
        <p role="status" className="text-sm empty:hidden">{message}</p>
    </Card>;
}
