import type { Metadata, Viewport } from "next";
import "./styles.css";
import "./theme.css";
import "./operations-ui.css";
import "./executive-design.css";
import { InstallProvider } from "./install-app";
import { DialogDismissal } from "./dialog-dismissal";

export const metadata: Metadata = { title: "Eva Business", description: "Administración de empresas y equipos", appleWebApp: { title: "Eva Business" }, icons: { apple: "/eva-icon-192.png" } };
export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover" };

export default function Layout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="es" data-theme="light" suppressHydrationWarning>
    <body><DialogDismissal /><InstallProvider>{children}</InstallProvider></body></html>;
}
