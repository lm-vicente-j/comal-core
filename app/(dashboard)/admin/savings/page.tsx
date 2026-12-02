import { getSavingsOverview } from "@/lib/actions/savings";
import { hasOpenJornada } from "@/lib/actions/jornada";
import SavingsManager from "./savings-manager";
import SavingsDeposit from "./savings-deposit";
import { requireAnyPageCapability } from "@/lib/server-permissions";
import { Card } from "@/components/ui/card";
import Link from "next/link";

export default async function SavingsPage() {
    const authorization = await requireAnyPageCapability(["savings.deposit", "savings.manage"]);
    if (authorization.role !== "ADMIN") {
        return <div className="w-full max-w-xl mx-auto p-4 md:p-6"><SavingsDeposit jornadaOpen={await hasOpenJornada()} /></div>;
    }
    const result = await getSavingsOverview();
    return <div className="w-full max-w-5xl mx-auto p-4 md:p-6">{result.success
        ? <SavingsManager overview={result.data} />
        : <Card className="p-6"><p role="alert">No se pudieron cargar los saldos de ahorro.</p><Link href="/admin/savings" className="underline">Volver a cargar</Link></Card>}</div>;
}
