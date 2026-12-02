import { ThemeButton } from "./theme-button";
import Link from "next/link";
import { Icon } from "./eva-icon";

export default function Page() {
  return <><header className="portal-header"><span className="brand"><span className="brand-mark"><Icon name="spark" /></span>EVA</span><ThemeButton /></header><main className="access-page"><div className="login">
    <span className="access-mark"><Icon name="grid" /></span><h1>Entrar a EVA</h1>
    <div className="stack portal-links">
      <Link href="/business"><Icon name="grid" /> Business Login</Link>
      <Link href="/customer"><Icon name="people" /> Customer Login</Link>
    </div>
  </div></main></>;
}
