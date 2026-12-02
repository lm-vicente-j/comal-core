"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { ArrowDownLeft, ArrowRight, ArrowUpRight, Plus, Target, Wallet } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { DataPagination, PaginationErrorState, usePaginationState, usePaginatedResource } from "@/components/pagination";
import { cancelGoal, getGoalsWithProgress, getRecentMovements, getSavingsOverview, performSavingsOperation, saveGoal, type SavingsOverview } from "@/lib/actions/savings";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { trackAction } from "@/lib/action-tracker";
import { getAutoRefreshTick, subscribeAutoRefresh } from "@/components/layout/auto-refresh";
import { createRequestId } from "@/lib/client-request-id";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { formatCurrencyCents, parseCents } from "@/lib/scaled-values";

type Goal = Extract<Awaited<ReturnType<typeof getGoalsWithProgress>>, { success: true }>["data"]["items"][number];
type Operation = "deposit" | "assign" | "spend" | "return";
type Draft = { requestId: string; type: Operation; destination: string; amount: string; note: string };

const AVAILABLE = "available";
const labels: Record<Operation | "release", string> = {
    release: "Liberar meta",
    deposit: "Apartar dinero",
    assign: "Asignar a una meta",
    spend: "Usar ahorro",
    return: "Devolver a caja",
};
const explanations: Record<Operation, string> = {
    deposit: "Separa efectivo de la caja para ahorrarlo. Es un traslado de dinero, no un gasto.",
    assign: "Destina parte del ahorro disponible a una meta. El total ahorrado y la caja no cambian.",
    spend: "Registra para qué usas el dinero ahorrado. Se descuenta del ahorro y no vuelve a descontarse de caja.",
    return: "Regresa dinero ahorrado a la caja de la jornada. El ahorro disminuye y el efectivo en caja aumenta.",
};

async function loadGoals(query: Parameters<typeof getGoalsWithProgress>[0]) {
    return trackAction(getGoalsWithProgress(query));
}
async function loadMovements(query: Parameters<typeof getRecentMovements>[0]) {
    return trackAction(getRecentMovements(query));
}

export default function SavingsManager({ overview: initialOverview }: { overview: SavingsOverview }) {
    const [overview, setOverview] = useState(initialOverview);
    const [overviewError, setOverviewError] = useState("");
    const overviewRequest = useRef(0);
    const refreshOverview = useCallback(async () => {
        const request = ++overviewRequest.current;
        try {
            const result = await trackAction(getSavingsOverview());
            if (request !== overviewRequest.current) return;
            if (result.success) { setOverview(result.data); setOverviewError(""); }
            else setOverviewError("No se pudieron actualizar los saldos de ahorro.");
        } catch {
            if (request === overviewRequest.current) setOverviewError("No se pudieron actualizar los saldos de ahorro.");
        }
    }, []);
    const tick = useSyncExternalStore(subscribeAutoRefresh, getAutoRefreshTick, getAutoRefreshTick);
    const lastOverviewTick = useRef(tick);
    useEffect(() => {
        if (lastOverviewTick.current === tick) return;
        lastOverviewTick.current = tick;
        void refreshOverview();
    }, [tick, refreshOverview]);
    const pagination = usePaginationState({ defaultTab: "goals" });
    const tab = pagination.tab === "movements" || pagination.tab === "pool" ? "movements" : "goals";
    const goals = usePaginatedResource(loadGoals, { ...pagination.query, filters: { status: "open" } }, { enabled: tab === "goals", onPageClamp: pagination.replacePage });
    const movements = usePaginatedResource(loadMovements, pagination.query, { enabled: tab === "movements", onPageClamp: pagination.replacePage });
    const savings = { ...overview, goals: goals.data?.items ?? [] };
    const [draft, setDraft] = useState<Draft | null>(null);
    const [selectedGoal, setSelectedGoal] = useState<Goal | null>(null);
    const selectedGoalId = draft && draft.destination !== AVAILABLE && draft.destination !== "" ? Number(draft.destination) : undefined;
    const selectedGoalResource = usePaginatedResource(loadGoals, { page: 1, pageSize: 1, filters: { status: "all", goalId: selectedGoalId } }, { enabled: selectedGoalId !== undefined });
    const liveGoal = selectedGoalResource.data?.items.find(goal => goal.id === selectedGoalId);
    const sourcePending = selectedGoalId !== undefined && selectedGoalResource.isPending;
    const sourceError = selectedGoalId !== undefined && selectedGoalResource.error;
    const sourceUnavailable = selectedGoalId !== undefined && !sourcePending && selectedGoalResource.data && !liveGoal;
    const sourceCancelled = liveGoal?.fundingStatus === "CANCELLED";
    const [error, setError] = useState("");
    const [notice, setNotice] = useState("");
    const [newGoalOpen, setNewGoalOpen] = useState(false);
    const [goalError, setGoalError] = useState("");
    const [cancelTarget, setCancelTarget] = useState<Goal | null>(null);
    const [cancelError, setCancelError] = useState("");
    const [pending, setPending] = useState(false);
    const pendingRef = useRef(false);
    const reserved = overview.reserved;
    const total = overview.balance;
    const chosenGoal = liveGoal ?? savings.goals.find(goal => goal.id === selectedGoalId) ?? (selectedGoal?.id === selectedGoalId ? selectedGoal : undefined);
    const sourceBalance = draft?.type === "deposit" ? overview.cash ?? 0
        : draft?.type === "assign" || draft?.destination === AVAILABLE ? overview.available
            : chosenGoal?.balance ?? 0;
    const amount = parseCents(draft?.amount ?? "");
    const bucketName = draft?.destination === AVAILABLE ? "Ahorro disponible" : chosenGoal?.name ?? "Selecciona una meta";
    const from = draft?.type === "deposit" ? "Caja de la jornada" : draft?.type === "assign" ? "Ahorro disponible" : bucketName;
    const to = draft?.type === "return" ? "Caja de la jornada" : draft?.type === "spend" ? "Gasto del ahorro" : bucketName;
    const cashClosed = overview.jornadaId === null;

    async function refresh() {
        goals.refresh();
        movements.refresh();
        await refreshOverview();
    }
    function openOperation(type: Operation, destination: string | number = AVAILABLE) {
        setError("");
        setSelectedGoal(savings.goals.find(goal => String(goal.id) === String(destination)) ?? null);
        setDraft({ requestId: createRequestId(), type, destination: type === "assign" && destination === AVAILABLE ? "" : String(destination), amount: "", note: "" });
    }
    async function saveOperation(event: FormEvent<HTMLFormElement>) {
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        if (!draft || pendingRef.current) return;
        if (sourcePending || sourceError || sourceUnavailable || sourceCancelled) return;
        if (amount === null || amount <= 0) { setError("Escribe un monto válido mayor a cero, con hasta dos decimales."); return; }
        if (draft.destination !== AVAILABLE && !chosenGoal) { setError("Selecciona una meta."); return; }
        if (draft.type === "spend" && !draft.note.trim()) { setError("Indica para qué se usará el ahorro."); return; }
        pendingRef.current = true;
        setPending(true);
        setError("");
        try {
            const result = await trackAction(performSavingsOperation({ requestId: draft.requestId, type: draft.type, goalId: draft.destination === AVAILABLE ? null : Number(draft.destination), amount, note: draft.note }));
            if (!result.success) { setError(result.error === "NO_OPEN_JORNADA" ? "Abre una jornada para mover dinero entre caja y ahorros." : result.error); return; }
            setNotice(`${labels[draft.type]}: ${formatCurrencyCents(amount)}. Movimiento registrado.`);
            setDraft(null);
            await refresh();
        } catch { setError("No se pudo confirmar el movimiento. Reintenta para comprobar el mismo registro sin duplicarlo."); }
        finally { pendingRef.current = false; setPending(false); }
    }
    async function createGoal(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (pendingRef.current) return;
        const fields = new FormData(event.currentTarget);
        const name = String(fields.get("name") ?? "").trim();
        const target = parseCents(String(fields.get("target") ?? ""));
        if (!name || target === null || target <= 0) { setGoalError("Escribe un nombre y un objetivo mayor a cero."); return; }
        pendingRef.current = true;
        setPending(true);
        setGoalError("");
        try {
            const deadline = String(fields.get("deadline") ?? "");
            const result = await trackAction(saveGoal({ name, targetAmount: target, deadline: deadline ? new Date(`${deadline}T00:00:00Z`) : null, description: String(fields.get("description") ?? "") }));
            if (!result.success) { setGoalError(result.error); return; }
            setNewGoalOpen(false);
            pagination.setTab("goals");
            setNotice(`Meta «${name}» creada.`);
            await refresh();
        } catch { setGoalError("No se pudo crear la meta. Inténtalo de nuevo."); }
        finally { pendingRef.current = false; setPending(false); }
    }

    async function cancelSelectedGoal() {
        if (!cancelTarget || pendingRef.current) return;
        pendingRef.current = true;
        setPending(true);
        setCancelError("");
        try {
            const result = await trackAction(cancelGoal(cancelTarget.id));
            if (!result.success) { setCancelError(result.error); await refresh(); return; }
            setNotice(`Meta «${cancelTarget.name}» cancelada. Su saldo quedó en el ahorro disponible.`);
            setCancelTarget(null);
            await refresh();
        } catch { setCancelError("No se pudo confirmar la cancelación. Actualiza los saldos antes de reintentar."); }
        finally { pendingRef.current = false; setPending(false); }
    }

    return (
        <div className="space-y-6">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="space-y-1">
                    <h1 className="text-2xl font-semibold tracking-tight">Ahorros</h1>
                    <p className="text-sm text-muted-foreground">Aparta dinero del negocio y decide para qué usarlo.</p>
                </div>
                <div className="flex flex-col gap-2 sm:flex-row">
                    <Button variant="outline" onClick={() => { setGoalError(""); setNewGoalOpen(true); }}><Plus aria-hidden="true" className="size-4" /> Nueva meta</Button>
                    <Button disabled={cashClosed} onClick={() => openOperation("deposit")}><ArrowDownLeft aria-hidden="true" className="size-4" /> Apartar dinero</Button>
                </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
                <Card className="gap-2 border-emerald-200 bg-emerald-50 p-4 shadow-none">
                    <p className="text-sm text-emerald-900">Total ahorrado</p>
                    <p className="break-words text-3xl font-semibold tracking-tight text-emerald-900">{formatCurrencyCents(total)}</p>
                    <p className="text-xs text-emerald-800">Disponible + apartado en metas</p>
                </Card>
                <Card className="gap-2 p-4 shadow-none">
                    <p className="text-sm text-muted-foreground">Apartado en metas</p>
                    <p className="break-words text-3xl font-semibold tracking-tight">{formatCurrencyCents(reserved)}</p>
                    <p className="text-xs text-muted-foreground">Dinero reservado para tus objetivos</p>
                </Card>
                <Card className="gap-2 p-4 shadow-none">
                    <p className="text-sm text-muted-foreground">Disponible para asignar</p>
                    <p className="break-words text-3xl font-semibold tracking-tight">{formatCurrencyCents(savings.available)}</p>
                    <p className="text-xs text-muted-foreground">Ahorrado, sin una meta asignada</p>
                </Card>
            </div>

            {cashClosed && <p className="rounded-lg border bg-muted/40 p-3 text-sm text-muted-foreground">Abre una jornada para apartar dinero desde caja o devolverlo. Puedes asignar y usar el ahorro existente.</p>}
            <p role="status" className="text-sm text-emerald-800 empty:hidden">{notice}</p>
            {overviewError && <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-destructive">{overviewError}<Button variant="outline" size="sm" onClick={() => void refreshOverview()}>Actualizar saldos</Button></div>}

            <Tabs value={tab} onValueChange={pagination.setTab} className="gap-5">
                <TabsList className="grid w-full grid-cols-2 sm:w-fit">
                    <TabsTrigger value="goals"><Target aria-hidden="true" className="size-4" /> Metas</TabsTrigger>
                    <TabsTrigger value="movements"><ArrowRight aria-hidden="true" className="size-4" /> Movimientos</TabsTrigger>
                </TabsList>
                <TabsContent value="goals" className="space-y-5">
                    <Card className="gap-4 p-4 shadow-none sm:p-5">
                        <div className="flex items-start gap-3">
                            <div className="rounded-lg bg-muted p-2"><Wallet aria-hidden="true" className="size-5" /></div>
                            <div className="min-w-0 flex-1 space-y-1">
                                <h2 className="font-semibold">Ahorro disponible</h2>
                                <p className="text-sm text-muted-foreground">Una reserva del negocio que puedes asignar a una meta o usar cuando la necesites.</p>
                            </div>
                        </div>
                        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                            <p className="break-words text-2xl font-semibold">{formatCurrencyCents(savings.available)}</p>
                            <div className="flex flex-wrap gap-2">
                                <Button variant="outline" size="sm" disabled={!savings.available} onClick={() => openOperation("assign")}>Asignar a meta</Button>
                                <Button variant="outline" size="sm" disabled={!savings.available} onClick={() => openOperation("spend")}>Usar ahorro</Button>
                                <Button variant="ghost" size="sm" disabled={cashClosed || !savings.available} onClick={() => openOperation("return")}>Devolver a caja</Button>
                            </div>
                        </div>
                    </Card>

                    <div className="space-y-1">
                        <h2 className="text-lg font-semibold">Tus metas</h2>
                        <p className="text-sm text-muted-foreground">El dinero de cada meta forma parte de tu ahorro total.</p>
                    </div>
                    {goals.error && <PaginationErrorState error={goals.error} onRetry={goals.refresh} />}
                    {goals.isPending && <p role="status" className="text-sm text-muted-foreground">Cargando metas…</p>}
                    {goals.data?.total === 0 && <Card className="p-6 text-center text-sm text-muted-foreground">Crea tu primera meta o comienza apartando dinero en el ahorro disponible.</Card>}
                    <div className="grid gap-4 md:grid-cols-2">
                        {savings.goals.map(goal => {
                            const gathered = goal.balance + goal.spent;
                            const progress = Math.min(100, (gathered / goal.targetAmount) * 100);
                            return (
                                <Card key={goal.id} className="min-w-0 gap-5 p-4 shadow-none sm:p-5">
                                    <div className="space-y-2">
                                        <div className="flex flex-wrap items-center justify-between gap-2">
                                            <Target aria-hidden="true" className="size-5 text-emerald-700" />
                                            <Badge variant="secondary">{gathered >= goal.targetAmount ? "Objetivo reunido" : "En progreso"}</Badge>
                                        </div>
                                        <h3 className="break-words text-lg font-semibold">{goal.name}</h3>
                                        {goal.description && <p className="break-words text-sm text-muted-foreground">{goal.description}</p>}
                                        {goal.deadline && <p className="text-xs text-muted-foreground">Fecha objetivo: {new Date(goal.deadline).toLocaleDateString("es-MX", { timeZone: "UTC" })}</p>}
                                    </div>
                                    <div className="space-y-2">
                                        <div className="flex flex-wrap items-baseline justify-between gap-1">
                                            <p className="break-words text-2xl font-semibold">{formatCurrencyCents(goal.balance)}</p>
                                            <span className="text-xs text-muted-foreground">apartado ahora</span>
                                        </div>
                                        <div role="progressbar" aria-label={`Avance de ${goal.name}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(progress)} className="h-2 overflow-hidden rounded-full bg-muted">
                                            <div className="h-full rounded-full bg-emerald-600 transition-all" style={{ width: `${progress}%` }} />
                                        </div>
                                        <div className="flex flex-wrap justify-between gap-1 text-xs text-muted-foreground">
                                            <span>Objetivo: {formatCurrencyCents(goal.targetAmount)}</span><span>{progress.toFixed(0)}% reunido</span>
                                        </div>
                                        <p className="text-xs text-muted-foreground">Usado: {formatCurrencyCents(goal.spent)} · Falta reunir: {formatCurrencyCents(Math.max(0, goal.targetAmount - gathered))}</p>
                                    </div>
                                    <div className="mt-auto grid grid-cols-2 gap-2 border-t pt-4">
                                        <Button size="sm" disabled={cashClosed} onClick={() => openOperation("deposit", goal.id)}>Apartar dinero</Button>
                                        <Button variant="outline" size="sm" disabled={!goal.balance} onClick={() => openOperation("spend", goal.id)}>Usar ahorro</Button>
                                        <Button variant="ghost" size="sm" disabled={!savings.available} onClick={() => openOperation("assign", goal.id)}>Asignar disponible</Button>
                                        <Button variant="ghost" size="sm" disabled={cashClosed || !goal.balance} onClick={() => openOperation("return", goal.id)}>Devolver a caja</Button>
                                    </div>
                                    {goal.fundingStatus === "ACTIVE" && <Button variant="ghost" size="sm" className="w-fit text-destructive" onClick={() => { setCancelTarget(goal); setCancelError(""); }}>Cancelar meta</Button>}
                                </Card>
                            );
                        })}
                    </div>
                    {goals.data && <DataPagination {...goals.data} onPageChange={pagination.setPage} onPageSizeChange={pagination.setPageSize} isPending={goals.isPending} totalLabel="metas" />}
                </TabsContent>

                <TabsContent value="movements" className="space-y-4">
                    <div className="space-y-1"><h2 className="text-lg font-semibold">Movimientos del ahorro</h2><p className="text-sm text-muted-foreground">Consulta de dónde salió el dinero y a dónde fue.</p></div>
                    {movements.isPending && <p role="status" className="text-sm text-muted-foreground">Cargando movimientos…</p>}
                    {movements.data?.total === 0 && <p className="text-sm text-muted-foreground">Aún no hay movimientos de ahorro.</p>}
                    <Card className="gap-0 divide-y px-4 py-0 shadow-none">
                        {(movements.data?.items ?? []).map(movement => (
                            <div key={movement.id} className="flex items-start gap-3 py-4">
                                <div className="rounded-lg bg-muted p-2">{movement.type === "deposit" ? <ArrowDownLeft aria-hidden="true" className="size-4 text-emerald-700" /> : movement.type === "assign" ? <ArrowRight aria-hidden="true" className="size-4" /> : <ArrowUpRight aria-hidden="true" className="size-4" />}</div>
                                <div className="min-w-0 flex-1 space-y-1">
                                    <div className="flex flex-wrap justify-between gap-x-3 gap-y-1"><h3 className="text-sm font-medium">{labels[movement.type]}</h3><p className="text-sm font-semibold">{formatCurrencyCents(movement.amount)}</p></div>
                                    <p className="break-words text-sm text-muted-foreground">{movement.from} → {movement.to}</p>
                                    {movement.note && <p className="break-words text-sm">{movement.note}</p>}
                                    <p className="text-xs text-muted-foreground">{new Date(movement.createdAt).toLocaleString("es-MX")}</p>
                                </div>
                            </div>
                        ))}
                    </Card>
                    {movements.error && <PaginationErrorState error={movements.error} onRetry={movements.refresh} />}
                    {movements.data && <DataPagination {...movements.data} onPageChange={pagination.setPage} onPageSizeChange={pagination.setPageSize} isPending={movements.isPending} totalLabel="movimientos" />}
                </TabsContent>
            </Tabs>

            <AlertDialog open={!!cancelTarget} onOpenChange={open => { if (!open && !pendingRef.current) setCancelTarget(null); }}>
                <AlertDialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
                    <AlertDialogHeader>
                        <AlertDialogTitle>Cancelar meta</AlertDialogTitle>
                        <AlertDialogDescription>¿Cancelar «{cancelTarget?.name}»? Su dinero apartado pasará al ahorro disponible y el historial se conservará. Saldo al abrir: {formatCurrencyCents(cancelTarget?.balance ?? 0)}.</AlertDialogDescription>
                    </AlertDialogHeader>
                    {cancelError && <p role="alert" className="text-sm text-destructive">{cancelError}</p>}
                    <AlertDialogFooter>
                        <AlertDialogCancel disabled={pending}>Volver</AlertDialogCancel>
                        <AlertDialogAction disabled={pending} onClick={event => { event.preventDefault(); void cancelSelectedGoal(); }}>{pending ? "Cancelando…" : "Cancelar meta"}</AlertDialogAction>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>

            <Dialog open={!!draft} onOpenChange={open => { if (!open && !pendingRef.current) setDraft(null); }}>
                <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
                    {draft && <form onSubmit={saveOperation} className="space-y-5"><fieldset disabled={pending} className="space-y-5">
                        <DialogHeader><DialogTitle>{labels[draft.type]}</DialogTitle><DialogDescription>{explanations[draft.type]}</DialogDescription></DialogHeader>
                        <div className="rounded-lg border bg-muted/40 p-3 text-sm"><p>Saldo en {draft.type === "deposit" ? "la caja de la jornada" : draft.type === "assign" ? "ahorro disponible" : bucketName}: <strong>{formatCurrencyCents(sourceBalance)}</strong></p></div>
                        <div className="space-y-2">
                            <Label htmlFor="savings-destination">{draft.type === "spend" || draft.type === "return" ? "Origen del ahorro" : "Destino del ahorro"}</Label>
                            <GoalPicker selected={chosenGoal ?? null} available={draft.type !== "assign"} value={draft.destination} disabled={pending} onSelect={goal => { setSelectedGoal(goal); setDraft({ ...draft, destination: goal ? String(goal.id) : AVAILABLE }); setError(""); }} />
                        </div>
                        <div className="space-y-2"><Label htmlFor="savings-amount">Monto</Label><Input id="savings-amount" inputMode="decimal" placeholder="0.00" value={draft.amount} onChange={event => { setDraft({ ...draft, amount: event.target.value }); setError(""); }} aria-invalid={!!error} aria-describedby={error ? "savings-operation-error" : undefined} /></div>
                        <div className="space-y-2"><Label htmlFor="savings-note">{draft.type === "spend" ? "¿Para qué usarás el ahorro?" : "Nota (opcional)"}</Label><Input id="savings-note" value={draft.note} onChange={event => setDraft({ ...draft, note: event.target.value })} maxLength={200} placeholder={draft.type === "spend" ? "Ej: compra del horno" : "Ej: ahorro de la semana"} /></div>
                        <div className="space-y-2 rounded-lg border p-3 text-sm"><p className="break-words">{from} → {to}</p><p className="text-muted-foreground">{draft.type === "deposit" ? "Caja disminuye · Ahorro aumenta" : draft.type === "assign" ? "Disponible disminuye · Meta aumenta · Caja sin cambios" : draft.type === "return" ? "Ahorro disminuye · Caja aumenta" : "Ahorro disminuye · Caja sin cambios"}</p></div>
                        {sourcePending && <p role="status" className="text-sm text-muted-foreground">Actualizando saldo de la meta…</p>}
                        {sourceError && <div role="alert" className="space-y-2 text-sm text-destructive"><p>No se pudo actualizar la meta.</p><Button type="button" variant="outline" size="sm" onClick={selectedGoalResource.refresh}>Reintentar</Button></div>}
                        {(sourceCancelled || sourceUnavailable) && <p role="alert" className="text-sm text-destructive">{sourceCancelled ? "La meta está cancelada. Selecciona otro origen o destino." : "La meta ya no está disponible. Selecciona otra."}</p>}
                        {error && <p id="savings-operation-error" role="alert" className="text-sm text-destructive">{error}</p>}
                        <DialogFooter><DialogClose asChild><Button type="button" variant="outline">Cancelar</Button></DialogClose><Button type="submit" disabled={!!(sourcePending || sourceError || sourceUnavailable || sourceCancelled)}>{pending ? "Guardando…" : "Confirmar movimiento"}</Button></DialogFooter></fieldset>
                    </form>}
                </DialogContent>
            </Dialog>

            <Dialog open={newGoalOpen} onOpenChange={open => { if (!pendingRef.current) setNewGoalOpen(open); }}>
                <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
                    <form onSubmit={createGoal} className="space-y-4"><fieldset disabled={pending} className="space-y-4">
                        <DialogHeader><DialogTitle>Nueva meta</DialogTitle><DialogDescription>Define para qué quieres ahorrar y cuánto necesitas reunir.</DialogDescription></DialogHeader>
                        <div className="space-y-2"><Label htmlFor="savings-goal-name">Nombre</Label><Input id="savings-goal-name" name="name" maxLength={80} placeholder="Ej: Horno industrial" required /></div>
                        <div className="space-y-2"><Label htmlFor="savings-goal-target">Monto objetivo</Label><Input id="savings-goal-target" name="target" inputMode="decimal" placeholder="0.00" required /></div>
                        <div className="space-y-2"><Label htmlFor="savings-goal-deadline">Fecha objetivo (opcional)</Label><Input id="savings-goal-deadline" name="deadline" type="date" /></div>
                        <div className="space-y-2"><Label htmlFor="savings-goal-description">Descripción (opcional)</Label><Input id="savings-goal-description" name="description" maxLength={200} placeholder="¿Qué quieres lograr?" /></div>
                        {goalError && <p role="alert" className="text-sm text-destructive">{goalError}</p>}
                        <DialogFooter><DialogClose asChild><Button type="button" variant="outline">Cancelar</Button></DialogClose><Button type="submit">{pending ? "Guardando…" : "Crear meta"}</Button></DialogFooter></fieldset>
                    </form>
                </DialogContent>
            </Dialog>
        </div>
    );
}

function GoalPicker({ selected, available, value, disabled, onSelect }: {
    selected: Goal | null; available: boolean; value: string; disabled: boolean; onSelect: (goal: Goal | null) => void;
}) {
    const [open, setOpen] = useState(false);
    const [page, setPage] = useState(1);
    const [pageSize, setPageSize] = useState(10);
    const [search, setSearch] = useState("");
    const resource = usePaginatedResource(loadGoals, { page, pageSize, search, filters: { status: "open" } }, { enabled: open, onPageClamp: setPage });
    return <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild><Button id="savings-destination" type="button" role="combobox" aria-label="Seleccionar ahorro" aria-expanded={open} variant="outline" className="w-full justify-start overflow-hidden" disabled={disabled}><span className="truncate">{value === AVAILABLE ? "Ahorro disponible" : selected?.name ?? "Selecciona una meta"}</span></Button></PopoverTrigger>
        <PopoverContent className="flex max-h-[var(--radix-popover-content-available-height)] w-[var(--radix-popover-trigger-width)] flex-col overflow-hidden p-0" align="start">
            <Command shouldFilter={false} className="min-h-0 flex-1">
                <CommandInput placeholder="Buscar meta…" value={search} maxLength={100} onValueChange={text => { setSearch(text); setPage(1); }} />
                <CommandList className="min-h-0 flex-1">
                    {available && <CommandItem value={AVAILABLE} onSelect={() => { onSelect(null); setOpen(false); }}>Ahorro disponible</CommandItem>}
                    {resource.isPending && <p role="status" className="p-3 text-sm">Cargando metas…</p>}
                    {!resource.isPending && !resource.error && <CommandEmpty>No hay metas para esta búsqueda.</CommandEmpty>}
                    {(resource.data?.items ?? []).map(goal => <CommandItem key={goal.id} value={String(goal.id)} onSelect={() => { onSelect(goal); setOpen(false); }}><span className="min-w-0 truncate">{goal.name}</span></CommandItem>)}
                </CommandList>
            </Command>
            {resource.error && <PaginationErrorState error={resource.error} onRetry={resource.refresh} />}
            {resource.data && <DataPagination {...resource.data} placement="inline" onPageChange={setPage} onPageSizeChange={size => { setPageSize(size); setPage(1); }} totalLabel="metas" isPending={resource.isPending} />}
        </PopoverContent>
    </Popover>;
}
