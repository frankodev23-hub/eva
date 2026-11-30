import type { Metadata } from "next";
import "./styles.css";

export const metadata: Metadata = { title: "EVA | Empresas", description: "Administración de empresas y equipos" };

export default function Layout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="es"><body>{children}</body></html>;
}
