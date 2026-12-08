import type { Metadata } from "next";
import "./styles.css";
import "./theme.css";
import "./operations-ui.css";
import { InstallProvider } from "./install-app";
import { DialogDismissal } from "./dialog-dismissal";

export const metadata: Metadata = { title: "Eva Business", description: "Administración de empresas y equipos", appleWebApp: { title: "Eva Business" }, icons: { apple: "/eva-icon-192.png" } };

export default function Layout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="es" suppressHydrationWarning>
    <head><script dangerouslySetInnerHTML={{ __html: `try {
      const theme = localStorage.getItem("eva:theme");
      if (theme === "light" || theme === "dark") document.documentElement.dataset.theme = theme;
    } catch {}` }} /></head><body><DialogDismissal /><InstallProvider>{children}</InstallProvider></body></html>;
}
