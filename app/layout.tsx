import type { Metadata, Viewport } from "next";
import "./styles.css";
import "./theme.css";
import "./operations-ui.css";
import "./executive-design.css";
import "./portal-chrome.css";
import "./operations-hotfix.css";
import { InstallProvider } from "./install-app";
import { DialogDismissal } from "./dialog-dismissal";
import { OperationToaster } from "./operation-alert";
import { TooltipProvider } from "./ui/shadcn/tooltip";

export const metadata: Metadata = { title: "Eva Business", description: "Administración de empresas y equipos", appleWebApp: { title: "Eva Business" }, icons: { apple: "/eva-icon-192.png" } };
export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover" };

export default function Layout({ children }: Readonly<{ children: React.ReactNode }>) {
  const localIdentity = process.env.NODE_ENV === "development" ? process.env.EVA_LOCAL_IDENTITY : undefined;
  return <html lang="es" data-theme="light" suppressHydrationWarning>
    <body><DialogDismissal /><TooltipProvider delayDuration={300}><InstallProvider>{children}</InstallProvider></TooltipProvider><OperationToaster/>
      {localIdentity && <span className="pointer-events-none fixed bottom-0 right-0 z-50 max-w-full truncate rounded-tl bg-muted px-2 py-0.5 text-[10px] text-muted-foreground">
        {localIdentity}
      </span>}
    </body></html>;
}
