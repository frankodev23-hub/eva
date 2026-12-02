import { ThemeButton } from "../theme-button";
import Link from "next/link";
import { Icon } from "../eva-icon";

export default function Page() {
  return <><header className="portal-header"><Link className="brand" href="/">EVA</Link><ThemeButton /></header><main className="access-page">
    <section className="login">
      <span className="access-mark"><Icon name="people" /></span>
      <h1>Customer Login</h1>
      <p className="muted">El acceso para clientes externos estará disponible próximamente.</p>
      <Link href="/business">Ir a Business Login</Link>
    </section>
  </main></>;
}
