import { notFound } from "next/navigation";
import { demoEnabled } from "@/lib/demo/config";
import DemoWorkbench from "./workbench";

export const dynamic = "force-dynamic";

export default function DemoPage() {
  if (!demoEnabled()) notFound();
  return <DemoWorkbench />;
}
