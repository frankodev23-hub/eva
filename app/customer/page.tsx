import { ThemeButton } from "../theme-button";
import Link from "next/link";
import { EvaBrand } from "../eva-brand";

export default function Page() {
  return <><header className="portal-header"><EvaBrand /><ThemeButton /></header><main className="access-page">
    <section className="login eva-signin">
      <img src="/eva-icon-192.png" width={48} height={48} alt="" />
      <h1>Acceso de clientes</h1>
      <p className="muted">El acceso para clientes externos estará disponible próximamente.</p>
      <Link href="/business">Ir al acceso de empresas</Link>
    </section>
  </main></>;
}
