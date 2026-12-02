import type { Metadata } from "next";
import "./styles.css";
import "./theme.css";

export const metadata: Metadata = { title: "EVA | Empresas", description: "Administración de empresas y equipos" };

export default function Layout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="es" suppressHydrationWarning>
    <head><script dangerouslySetInnerHTML={{ __html: `try {
      const theme = localStorage.getItem("eva:theme");
      if (theme === "light" || theme === "dark") document.documentElement.dataset.theme = theme;
    } catch {}` }} /></head><body>{children}</body></html>;
}
