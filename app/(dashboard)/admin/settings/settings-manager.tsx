"use client";

import { useState } from "react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Landmark, MonitorSmartphone } from "lucide-react";
import { saveSettings, type BusinessSettings } from "@/lib/actions/settings";
import {
  useDeviceSettings,
  useDeviceSettingsHydration,
} from "@/lib/device-settings";
import { parseCents } from "@/lib/scaled-values";
import {
  DevicePrintingSection,
  ReceiptSettingsSection,
} from "@/components/printing";
import { isAllowedLanPrinterHost } from "@/lib/printing/validation";
import type { ReceiptBusinessInfo } from "@/lib/printing/types";

type Alert = { type: "success" | "error"; message: string };

export default function SettingsManager({
  settings,
  operatorName = null,
}: {
  settings: BusinessSettings;
  operatorName?: string | null;
}) {
  const receiptBusiness: ReceiptBusinessInfo = {
    businessName: settings.businessName,
    businessAddress: settings.businessAddress,
    businessPhone: settings.businessPhone,
    receiptFooter: settings.receiptFooter,
    paperWidth: settings.receiptPaperWidth,
    logoDataUrl: settings.receiptLogoDataUrl,
    showLogo: settings.receiptShowLogo,
  };
  const networkPrinterConfigured =
    settings.networkPrinterEnabled &&
    isAllowedLanPrinterHost(settings.networkPrinterHost);

  return (
    <Tabs defaultValue="business" className="w-full gap-4">
      <TabsList className="w-full sm:w-auto grid grid-cols-2 sm:inline-flex">
        <TabsTrigger value="business" className="cursor-pointer">
          <Landmark className="h-4 w-4" /> Negocio
        </TabsTrigger>
        <TabsTrigger value="device" className="cursor-pointer">
          <MonitorSmartphone className="h-4 w-4" /> Dispositivo
        </TabsTrigger>
      </TabsList>
      <TabsContent value="business" className="space-y-6">
        <BusinessSettingsCard settings={settings} />
        <ReceiptSettingsSection settings={settings} />
      </TabsContent>
      <TabsContent value="device">
        <DeviceSettingsCard
          receiptBusiness={receiptBusiness}
          networkPrinterConfigured={networkPrinterConfigured}
          operatorName={operatorName}
        />
      </TabsContent>
    </Tabs>
  );
}

function BusinessSettingsCard({ settings }: { settings: BusinessSettings }) {
  const [clabe, setClabe] = useState(settings.clabe);
  const [cashTolerance, setCashTolerance] = useState(
    (settings.cashCountToleranceCents / 100).toFixed(2),
  );
  const [errors, setErrors] = useState<Record<string, string[]>>({});
  const [toleranceError, setToleranceError] = useState<string | null>(null);
  const [alert, setAlert] = useState<Alert | null>(null);
  const [saving, setSaving] = useState(false);

  const handleSave = async () => {
    setErrors({});
    setToleranceError(null);
    setAlert(null);
    const toleranceCents = parseCents(cashTolerance);
    if (toleranceCents === null || toleranceCents < 0) {
      setToleranceError("Ingresa una tolerancia válida en pesos.");
      return;
    }
    setSaving(true);
    const res = await saveSettings({
      clabe,
      cashCountToleranceCents: toleranceCents,
    });
    setSaving(false);

    if (res.success) {
      setAlert({ type: "success", message: "Configuración guardada." });
      setTimeout(() => setAlert(null), 4000);
    } else {
      if (res.fieldErrors) setErrors(res.fieldErrors);
      setAlert({
        type: "error",
        message:
          res.error === "PERMISSION DENIED"
            ? "No tienes permiso para modificar la configuración del negocio."
            : res.error || "Error al guardar.",
      });
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Landmark className="h-5 w-5 text-orange-500" />
          Datos del negocio
        </CardTitle>
        <CardDescription>
          Se guardan en el servidor y se comparten entre todos los dispositivos.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {alert && (
          <div
            className={`rounded p-3 text-sm font-medium ${
              alert.type === "success"
                ? "bg-green-100 text-green-700"
                : "bg-red-100 text-red-700"
            }`}
          >
            {alert.message}
          </div>
        )}

        <div className="flex flex-col gap-2">
          <Label htmlFor="clabe">CLABE interbancaria</Label>
          <Input
            id="clabe"
            inputMode="numeric"
            maxLength={18}
            placeholder="18 dígitos"
            value={clabe}
            onChange={(e) => setClabe(e.target.value.replace(/\D/g, ""))}
          />
          <p className="text-xs text-muted-foreground">
            Cuenta a la que los clientes envían transferencias.
          </p>
          {errors.clabe && (
            <p className="text-xs text-red-500">{errors.clabe[0]}</p>
          )}
        </div>

        <div className="flex flex-col gap-2">
          <Label htmlFor="cashCountTolerance">
            Tolerancia para diferencias de caja
          </Label>
          <Input
            id="cashCountTolerance"
            type="number"
            inputMode="decimal"
            min="0"
            step="0.01"
            value={cashTolerance}
            onChange={(e) => setCashTolerance(e.target.value)}
          />
          <p className="text-xs text-muted-foreground">
            Diferencias dentro de este monto se marcan como equilibradas. Usa
            pesos; cero exige coincidencia exacta.
          </p>
          {toleranceError && (
            <p className="text-xs text-red-500">{toleranceError}</p>
          )}
        </div>

        <Button
          onClick={handleSave}
          disabled={saving}
          className="cursor-pointer"
        >
          {saving ? "Guardando..." : "Guardar"}
        </Button>
      </CardContent>
    </Card>
  );
}

function DeviceSettingsCard({
  receiptBusiness,
  networkPrinterConfigured,
  operatorName,
}: {
  receiptBusiness: ReceiptBusinessInfo;
  networkPrinterConfigured: boolean;
  operatorName: string | null;
}) {
  useDeviceSettingsHydration();
  const hydrated = useDeviceSettings((s) => s.hydrated);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <MonitorSmartphone className="h-5 w-5 text-orange-500" />
          Este dispositivo
        </CardTitle>
        <CardDescription>
          Se guarda solo en este navegador. Otros dispositivos no lo ven.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {/* Gate on hydration so the inner form's initial state is seeded
                    from localStorage in a single render (avoids syncing via an
                    effect and the server/client value mismatch). */}
        {hydrated ? (
          <DeviceSettingsForm
            receiptBusiness={receiptBusiness}
            networkPrinterConfigured={networkPrinterConfigured}
            operatorName={operatorName}
          />
        ) : (
          <DeviceSettingsSkeleton />
        )}
      </CardContent>
    </Card>
  );
}

function DeviceSettingsForm({
  receiptBusiness,
  networkPrinterConfigured,
  operatorName,
}: {
  receiptBusiness: ReceiptBusinessInfo;
  networkPrinterConfigured: boolean;
  operatorName: string | null;
}) {
  const deviceName = useDeviceSettings((s) => s.deviceName);
  const setDeviceName = useDeviceSettings((s) => s.setDeviceName);

  // Local draft so typing doesn't rewrite localStorage on every keystroke;
  // committed on save. Initialized from the persisted value (this component
  // only mounts once storage has been read).
  const [draft, setDraft] = useState(deviceName);
  const [saved, setSaved] = useState(false);

  const handleSave = () => {
    setDeviceName(draft.trim());
    setSaved(true);
    setTimeout(() => setSaved(false), 4000);
  };

  return (
    <div className="space-y-6">
      <div className="space-y-4">
        {saved && (
          <div className="rounded p-3 text-sm font-medium bg-green-100 text-green-700">
            Preferencia guardada en este dispositivo.
          </div>
        )}

        <div className="flex flex-col gap-2">
          <Label htmlFor="deviceName">Nombre de este dispositivo</Label>
          <Input
            id="deviceName"
            placeholder="Ej: Caja principal"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
          />
          <p className="text-xs text-muted-foreground">
            Ayuda a identificar esta terminal (mostrador, barra, móvil...).
          </p>
        </div>

        <Button onClick={handleSave} className="cursor-pointer">
          Guardar en este dispositivo
        </Button>
      </div>

      <DevicePrintingSection
        receiptBusiness={receiptBusiness}
        networkPrinterConfigured={networkPrinterConfigured}
        operatorName={operatorName}
      />
    </div>
  );
}

function DeviceSettingsSkeleton() {
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor="deviceName">Nombre de este dispositivo</Label>
      <Input id="deviceName" placeholder="Ej: Caja principal" disabled />
      <p className="text-xs text-muted-foreground">
        Ayuda a identificar esta terminal (mostrador, barra, móvil...).
      </p>
    </div>
  );
}
