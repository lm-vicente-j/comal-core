"use client";

import { useSyncExternalStore } from "react";
import { DEMO_ACCOUNTS } from "@/lib/demo/config";

const subscribe = () => () => {};
const supportsIsolation = () => "credentialless" in HTMLIFrameElement.prototype;

export default function DemoWorkbench() {
  const isolatedFrames = useSyncExternalStore(subscribe, supportsIsolation, () => false);
  return <main className="flex min-h-dvh flex-col bg-stone-100 p-4 text-stone-900 md:p-6 xl:h-dvh xl:min-h-0 xl:overflow-hidden">
    <header className="mx-auto w-full max-w-[1800px] shrink-0 xl:max-h-[35dvh] xl:overflow-y-auto">
      <p className="text-sm font-semibold text-orange-700">Comal Core · Demo pública</p>
      <h1 className="mt-1 text-2xl font-bold">Un negocio, dos dispositivos</h1>
      <p className="mt-2 max-w-3xl text-sm">Prueba caja y mesero al mismo tiempo. Los cambios se guardan y aparecen en el otro dispositivo en unos segundos. Usa solo datos ficticios; otros visitantes comparten este negocio.</p>
      <details className="my-4 rounded-xl border border-stone-200 bg-white p-4">
        <summary className="cursor-pointer font-semibold">Recorrido de la demo</summary>
        <ol className="mt-3 grid list-decimal gap-3 pl-5 text-sm lg:grid-cols-3 lg:gap-6">
          <li><strong>Autorizar al mesero.</strong> Ingresa como propietario en Caja. En Mesero, pulsa «Autorizar dispositivo» y «Solicitar acceso». En Caja → Acceso, aprueba el código como dispositivo móvil. Luego ingresa como mesero.</li>
          <li><strong>Tomar un pedido y cobrarlo.</strong> En Mesero, agrega tacos a Mesa 1. En Caja, abre la misma mesa, comprueba el pedido y cobra en efectivo. La cuenta debe desaparecer del Mesero.</li>
          <li><strong>Cobrar una deuda y revocar acceso.</strong> En Caja → Deudores, cobra los $50 de Ana Demo. Comprueba el cambio en la otra pantalla. Después revoca la terminal desde Acceso; el Mesero vuelve al login.</li>
        </ol>
      </details>
      <p className="mb-4 text-xs text-stone-600">La sesión del Mesero es temporal: al recargar esta página debes volver a autorizarla. Para conservar ambas sesiones, usa dos perfiles de navegador o dos dispositivos reales.</p>
    </header>
    <div className="mx-auto grid w-full max-w-[1800px] gap-4 xl:min-h-0 xl:flex-1 xl:grid-cols-2">
      <section className="flex min-h-0 flex-col overflow-hidden rounded-xl border border-stone-300 bg-white">
        <div className="shrink-0 border-b bg-orange-50 p-3">
          <h2 className="font-bold">Caja · Propietario</h2>
          <p className="text-sm">{DEMO_ACCOUNTS.owner.email} · {DEMO_ACCOUNTS.owner.password}</p>
        </div>
        <iframe name="demo-cash" title="Dispositivo Caja" src="/login" className="h-[700px] w-full border-0 xl:h-0 xl:min-h-0 xl:flex-1" />
      </section>
      <section className="flex min-h-0 flex-col overflow-hidden rounded-xl border border-stone-300 bg-white">
        <div className="shrink-0 border-b bg-sky-50 p-3">
          <h2 className="font-bold">Mesero · Dispositivo móvil</h2>
          <p className="text-sm">Usuario: {DEMO_ACCOUNTS.staff.username} · PIN: {DEMO_ACCOUNTS.staff.pin}</p>
        </div>
        {isolatedFrames ? <iframe name="demo-waiter" title="Dispositivo Mesero" ref={frame => {
          if (!frame || frame.getAttribute("src")) return;
          // Set before src so the first navigation already has isolated cookies.
          frame.setAttribute("credentialless", "");
          frame.src = "/login";
        }} className="h-[700px] w-full border-0 xl:h-0 xl:min-h-0 xl:flex-1" /> : <div className="p-6 text-sm">
          <p>Abre esta demo en Chrome o Edge para usar las dos pantallas aquí.</p>
          <p className="mt-3">En otros navegadores, abre <strong>/login</strong> en otro perfil o en una ventana privada e ingresa con las credenciales del mesero. Dos pestañas normales comparten la sesión.</p>
        </div>}
      </section>
    </div>
  </main>;
}
