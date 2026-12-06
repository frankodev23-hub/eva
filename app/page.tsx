import Link from "next/link";
import { EvaBrand } from "./eva-brand";
import { Icon } from "./eva-icon";
import { ThemeButton } from "./theme-button";

export default function Page() {
  return <>
    <header className="portal-header"><EvaBrand /><ThemeButton /></header>
    <main className="eva-access">
      <section className="eva-access-card" aria-labelledby="access-title">
        <div className="eva-access-intro">
          <img src="/eva-icon-192.png" width={64} height={64} alt="" />
          <h1 id="access-title">Entrar a Eva Business</h1>
          <p>Elige el acceso que corresponde a tu cuenta.</p>
        </div>
        <nav className="eva-access-options" aria-label="Opciones de acceso">
          <Link href="/business">
            <span className="eva-access-icon"><Icon name="grid" /></span>
            <span><strong>Empresas y equipos</strong><small>Administradores y empleados</small></span>
            <Icon name="right" />
          </Link>
          <Link href="/customer">
            <span className="eva-access-icon"><Icon name="people" /></span>
            <span><strong>Clientes</strong><small>Portal de clientes</small></span>
            <Icon name="right" />
          </Link>
        </nav>
      </section>
    </main>
  </>;
}
