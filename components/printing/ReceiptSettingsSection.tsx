"use client";

import { useRef, useState } from "react";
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
import { Checkbox } from "@/components/ui/checkbox";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ImagePlus, Loader2, Network, Printer, Receipt, Trash2 } from "lucide-react";
import { testNetworkPrinterAction } from "@/lib/actions/printing";
import { saveSettings, type BusinessSettings } from "@/lib/actions/settings";
import { processLogoFileForReceipt } from "@/lib/printing/logo-client";
import type {
  EscPosCodepage,
  NetworkPrinterCutMode,
  PaperWidth,
  ReceiptLogoRaster,
} from "@/lib/printing/types";
import { isAllowedLanPrinterHost } from "@/lib/printing/validation";

type Alert = { type: "success" | "error"; message: string };

function mapTestError(code: string | undefined): string {
  switch (code) {
    case "DEMO_BROWSER_PRINT_ONLY":
      return "En la demo, usa la impresión del navegador; la impresora de red está deshabilitada.";
    case "PERMISSION_DENIED":
      return "Solo el propietario puede probar la impresora de red.";
    case "PRINTER_NOT_CONFIGURED":
      return "Habilita la impresora de red con una IP local válida y guarda primero.";
    case "PRINTER_UNREACHABLE":
      return "No se pudo conectar con la impresora en la IP y puerto indicados.";
    case "PRINTER_TIMEOUT":
      return "La impresora tardó demasiado en responder.";
    default:
      return "No se pudo imprimir el ticket de prueba.";
  }
}

export function ReceiptSettingsSection({
  settings,
}: {
  settings: BusinessSettings;
}) {
  const [businessName, setBusinessName] = useState(settings.businessName);
  const [businessAddress, setBusinessAddress] = useState(
    settings.businessAddress,
  );
  const [businessPhone, setBusinessPhone] = useState(settings.businessPhone);
  const [receiptFooter, setReceiptFooter] = useState(settings.receiptFooter);
  const [paperWidth, setPaperWidth] = useState<PaperWidth>(
    settings.receiptPaperWidth,
  );

  const [logoDataUrl, setLogoDataUrl] = useState(settings.receiptLogoDataUrl);
  const [showLogo, setShowLogo] = useState(settings.receiptShowLogo);
  const [logoRaster, setLogoRaster] = useState<ReceiptLogoRaster | null>(null);
  const [logoDirty, setLogoDirty] = useState(false);
  const [logoProcessing, setLogoProcessing] = useState(false);
  const [logoError, setLogoError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [networkEnabled, setNetworkEnabled] = useState(
    settings.networkPrinterEnabled,
  );
  const [networkHost, setNetworkHost] = useState(settings.networkPrinterHost);
  const [networkPort, setNetworkPort] = useState(
    String(settings.networkPrinterPort),
  );
  const [cutMode, setCutMode] = useState<NetworkPrinterCutMode>(
    settings.networkPrinterCutMode,
  );
  const [openDrawerOnCash, setOpenDrawerOnCash] = useState(
    settings.networkPrinterOpenDrawerOnCash,
  );
  const [codepage, setCodepage] = useState<EscPosCodepage>(
    settings.networkPrinterCodepage,
  );

  const [savedNetwork, setSavedNetwork] = useState({
    enabled: settings.networkPrinterEnabled,
    host: settings.networkPrinterHost,
    port: String(settings.networkPrinterPort),
    cutMode: settings.networkPrinterCutMode,
    openDrawerOnCash: settings.networkPrinterOpenDrawerOnCash,
    codepage: settings.networkPrinterCodepage,
  });

  const [errors, setErrors] = useState<Record<string, string[]>>({});
  const [alert, setAlert] = useState<Alert | null>(null);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testAlert, setTestAlert] = useState<Alert | null>(null);

  const isNetworkDirty =
    networkEnabled !== savedNetwork.enabled ||
    networkHost.trim() !== savedNetwork.host ||
    networkPort.trim() !== savedNetwork.port ||
    cutMode !== savedNetwork.cutMode ||
    openDrawerOnCash !== savedNetwork.openDrawerOnCash ||
    codepage !== savedNetwork.codepage;

  const canTestNetwork =
    savedNetwork.enabled &&
    isAllowedLanPrinterHost(savedNetwork.host) &&
    !isNetworkDirty &&
    !saving &&
    !testing;

  const handleLogoFileChange = async (
    event: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;

    setLogoError(null);
    setLogoProcessing(true);
    try {
      const processed = await processLogoFileForReceipt(file);
      setLogoDataUrl(processed.logoDataUrl);
      setLogoRaster(processed.logoRaster);
      setLogoDirty(true);
    } catch (err) {
      setLogoError(
        err instanceof Error
          ? err.message
          : "No se pudo procesar el logotipo seleccionado.",
      );
    } finally {
      setLogoProcessing(false);
    }
  };

  const handleRemoveLogo = () => {
    setLogoError(null);
    setLogoDataUrl("");
    setLogoRaster(null);
    setLogoDirty(true);
  };

  const handleSave = async () => {
    setErrors({});
    setAlert(null);
    setLogoError(null);

    const parsedPort = Number(networkPort.trim());
    if (
      !Number.isInteger(parsedPort) ||
      parsedPort < 1 ||
      parsedPort > 65535
    ) {
      setErrors({
        networkPrinterPort: ["El puerto debe estar entre 1 y 65535."],
      });
      return;
    }

    const trimmedHost = networkHost.trim();
    if (networkEnabled && !isAllowedLanPrinterHost(trimmedHost)) {
      setErrors({
        networkPrinterHost: [
          "Ingresa una IPv4 local válida (ej. 192.168.1.50).",
        ],
      });
      return;
    }

    setSaving(true);
    try {
      const res = await saveSettings({
        businessName,
        businessAddress,
        businessPhone,
        receiptFooter,
        receiptPaperWidth: paperWidth,
        receiptShowLogo: showLogo,
        ...(logoDirty
          ? {
              receiptLogoDataUrl: logoDataUrl,
              receiptLogoRaster: logoDataUrl ? logoRaster : null,
            }
          : {}),
        networkPrinterEnabled: networkEnabled,
        networkPrinterHost: trimmedHost,
        networkPrinterPort: parsedPort,
        networkPrinterCutMode: cutMode,
        networkPrinterOpenDrawerOnCash: openDrawerOnCash,
        networkPrinterCodepage: codepage,
      });

      if (res.success) {
        setLogoDirty(false);
        setSavedNetwork({
          enabled: networkEnabled,
          host: trimmedHost,
          port: String(parsedPort),
          cutMode,
          openDrawerOnCash,
          codepage,
        });
        setAlert({
          type: "success",
          message: "Configuración de recibos e impresora guardada.",
        });
        window.setTimeout(() => setAlert(null), 4000);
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
    } catch {
      setAlert({ type: "error", message: "No se pudo guardar. Revisa tu conexión e intenta de nuevo." });
    } finally {
      setSaving(false);
    }
  };

  const handleTestNetworkPrinter = async () => {
    setTestAlert(null);
    setTesting(true);
    try {
      const res = await testNetworkPrinterAction();
      if (res.success) {
        setTestAlert({
          type: "success",
          message: `Ticket de prueba enviado (${res.data.bytesSent} bytes).`,
        });
      } else {
        setTestAlert({
          type: "error",
          message: mapTestError(res.error),
        });
      }
    } catch {
      setTestAlert({
        type: "error",
        message: "No se pudo imprimir el ticket de prueba.",
      });
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Receipt className="h-5 w-5 text-orange-500" />
            Recibos de cliente
          </CardTitle>
          <CardDescription>
            Datos del encabezado, logotipo y tamaño de papel compartidos por todos
            los dispositivos del POS.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {alert && (
            <div
              role="status"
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
            <Label htmlFor="businessName">Nombre del negocio</Label>
            <Input
              id="businessName"
              maxLength={80}
              placeholder="Ej: Tacos El Comal"
              value={businessName}
              onChange={(e) => setBusinessName(e.target.value)}
            />
            {errors.businessName && (
              <p className="text-xs text-red-500">{errors.businessName[0]}</p>
            )}
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor="businessAddress">Dirección</Label>
            <textarea
              id="businessAddress"
              rows={2}
              maxLength={200}
              placeholder="Calle, número, colonia..."
              value={businessAddress}
              onChange={(e) => setBusinessAddress(e.target.value)}
              className="border-input placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-ring/50 min-h-16 w-full rounded-md border bg-transparent px-3 py-2 text-sm shadow-xs outline-none focus-visible:ring-[3px]"
            />
            {errors.businessAddress && (
              <p className="text-xs text-red-500">
                {errors.businessAddress[0]}
              </p>
            )}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-2">
              <Label htmlFor="businessPhone">Teléfono</Label>
              <Input
                id="businessPhone"
                maxLength={30}
                placeholder="Ej: 55 1234 5678"
                value={businessPhone}
                onChange={(e) => setBusinessPhone(e.target.value)}
              />
              {errors.businessPhone && (
                <p className="text-xs text-red-500">
                  {errors.businessPhone[0]}
                </p>
              )}
            </div>

            <div className="flex flex-col gap-2">
              <Label htmlFor="receiptPaperWidth">
                Ancho de papel por defecto
              </Label>
              <Select
                value={paperWidth}
                onValueChange={(value) => setPaperWidth(value as PaperWidth)}
              >
                <SelectTrigger id="receiptPaperWidth" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="80mm">80 mm (estándar)</SelectItem>
                  <SelectItem value="58mm">58 mm (angosto)</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="flex flex-col gap-2">
            <Label htmlFor="receiptFooter">Mensaje al pie del recibo</Label>
            <textarea
              id="receiptFooter"
              rows={2}
              maxLength={200}
              placeholder="Ej: ¡Gracias por su preferencia!"
              value={receiptFooter}
              onChange={(e) => setReceiptFooter(e.target.value)}
              className="border-input placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-ring/50 min-h-16 w-full rounded-md border bg-transparent px-3 py-2 text-sm shadow-xs outline-none focus-visible:ring-[3px]"
            />
            {errors.receiptFooter && (
              <p className="text-xs text-red-500">{errors.receiptFooter[0]}</p>
            )}
          </div>

          <div className="space-y-2 rounded-md border p-3">
            <div className="flex items-start gap-2">
              <Checkbox
                id="receiptNameOnly"
                checked={!showLogo}
                disabled={saving}
                onCheckedChange={(checked) => setShowLogo(checked !== true)}
                aria-describedby="receiptNameOnlyDescription"
              />
              <div>
                <Label htmlFor="receiptNameOnly" className="cursor-pointer">
                  Solo nombre del negocio, sin logotipo
                </Label>
                <p id="receiptNameOnlyDescription" className="text-xs text-muted-foreground">
                  Oculta el logotipo en la vista previa y en los recibos impresos. La imagen se conserva para volver a usarla.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <Label htmlFor="receiptLogoFile">Logotipo del negocio</Label>
                <p className="text-xs text-muted-foreground">
                  PNG, JPEG o WebP (máx. 2 MB). Se optimiza a monocromo térmico
                  (hasta 384×192 px).
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={fileInputRef}
                  id="receiptLogoFile"
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={handleLogoFileChange}
                  className="sr-only"
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={logoProcessing || saving}
                  onClick={() => fileInputRef.current?.click()}
                  className="cursor-pointer gap-1.5"
                >
                  {logoProcessing ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                  ) : (
                    <ImagePlus className="h-4 w-4" aria-hidden />
                  )}
                  {logoDataUrl ? "Cambiar logotipo" : "Subir logotipo"}
                </Button>
                {logoDataUrl ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={logoProcessing || saving}
                    onClick={handleRemoveLogo}
                    className="cursor-pointer gap-1.5 text-red-600 hover:text-red-700"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden />
                    Quitar logotipo
                  </Button>
                ) : null}
              </div>
            </div>

            {!showLogo ? (
              <div className="rounded border bg-gray-50 p-3 text-center font-mono font-bold text-black">
                {businessName.trim() || "Comal Core"}
              </div>
            ) : logoDataUrl ? (
              <div className="flex flex-col items-center justify-center rounded border bg-gray-50 p-3">
                {/* Preview uses the generated PNG data URL matching thermal browser output. */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={logoDataUrl}
                  alt="Vista previa del logotipo del recibo"
                  className="max-h-24 w-auto object-contain grayscale contrast-125"
                />
                <span className="mt-1 text-[11px] text-muted-foreground">
                  Vista previa en recibo térmico
                </span>
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">
                Sin logotipo configurado.
              </p>
            )}

            {(logoError || errors.receiptLogoDataUrl) && (
              <p role="alert" className="text-xs text-red-600">
                {logoError ?? errors.receiptLogoDataUrl?.[0]}
              </p>
            )}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Network className="h-5 w-5 text-orange-500" />
            Impresora térmica de red (ESC/POS)
          </CardTitle>
          <CardDescription>
            Impresión directa por red local (TCP/9100) sin diálogo del navegador.
            Requiere que el servidor de Comal Core esté en la misma red LAN que
            la impresora; en despliegues en la nube usa el modo navegador.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex items-center gap-2">
            <Checkbox
              id="networkPrinterEnabled"
              checked={networkEnabled}
              onCheckedChange={(checked) => setNetworkEnabled(checked === true)}
            />
            <Label
              htmlFor="networkPrinterEnabled"
              className="cursor-pointer font-medium"
            >
              Habilitar impresora térmica de red
            </Label>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-2">
              <Label htmlFor="networkPrinterHost">Dirección IP local</Label>
              <Input
                id="networkPrinterHost"
                placeholder="Ej: 192.168.1.50"
                value={networkHost}
                onChange={(e) => setNetworkHost(e.target.value)}
              />
              <p className="text-xs text-muted-foreground">
                Solo IPs privadas LAN (192.168.x.x, 10.x.x.x, 172.16–31.x.x).
              </p>
              {errors.networkPrinterHost && (
                <p className="text-xs text-red-500">
                  {errors.networkPrinterHost[0]}
                </p>
              )}
            </div>

            <div className="flex flex-col gap-2">
              <Label htmlFor="networkPrinterPort">Puerto TCP</Label>
              <Input
                id="networkPrinterPort"
                inputMode="numeric"
                value={networkPort}
                onChange={(e) =>
                  setNetworkPort(e.target.value.replace(/\D/g, ""))
                }
              />
              <p className="text-xs text-muted-foreground">
                Por defecto 9100 para impresoras ESC/POS de red.
              </p>
              {errors.networkPrinterPort && (
                <p className="text-xs text-red-500">
                  {errors.networkPrinterPort[0]}
                </p>
              )}
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-2">
              <Label htmlFor="networkPrinterCutMode">Corte de papel</Label>
              <Select
                value={cutMode}
                onValueChange={(value) =>
                  setCutMode(value as NetworkPrinterCutMode)
                }
              >
                <SelectTrigger id="networkPrinterCutMode" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="partial">Corte parcial</SelectItem>
                  <SelectItem value="full">Corte completo</SelectItem>
                  <SelectItem value="none">Sin corte automático</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="flex flex-col gap-2">
              <Label htmlFor="networkPrinterCodepage">
                Codificación de caracteres
              </Label>
              <Select
                value={codepage}
                onValueChange={(value) => setCodepage(value as EscPosCodepage)}
              >
                <SelectTrigger id="networkPrinterCodepage" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="cp850">CP850 (Multilingüe / Español)</SelectItem>
                  <SelectItem value="wpc1252">WPC1252 (Windows Latino)</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Checkbox
              id="networkPrinterOpenDrawerOnCash"
              checked={openDrawerOnCash}
              onCheckedChange={(checked) =>
                setOpenDrawerOnCash(checked === true)
              }
            />
            <Label
              htmlFor="networkPrinterOpenDrawerOnCash"
              className="cursor-pointer font-normal"
            >
              Abrir cajón de dinero al cobrar en efectivo
            </Label>
          </div>

          {testAlert && (
            <div
              role="status"
              className={`rounded p-3 text-sm font-medium ${
                testAlert.type === "success"
                  ? "bg-green-100 text-green-700"
                  : "bg-red-100 text-red-700"
              }`}
            >
              {testAlert.message}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <Button
              type="button"
              onClick={handleSave}
              disabled={saving || logoProcessing}
              className="cursor-pointer"
            >
              {saving ? "Guardando..." : "Guardar recibos e impresora"}
            </Button>

            <Button
              type="button"
              variant="outline"
              disabled={!canTestNetwork}
              onClick={() => void handleTestNetworkPrinter()}
              className="cursor-pointer gap-1.5"
            >
              {testing ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
              ) : (
                <Printer className="h-4 w-4" aria-hidden />
              )}
              {testing ? "Imprimiendo prueba..." : "Imprimir ticket de prueba"}
            </Button>
          </div>

          {isNetworkDirty && (
            <p className="text-xs text-muted-foreground">
              Guarda los cambios de red antes de enviar un ticket de prueba.
            </p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
