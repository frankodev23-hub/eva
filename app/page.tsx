import Link from "next/link";
import { Icon } from "./eva-icon";

export default function Page() {
  return <><header><strong>EVA</strong></header><main><div className="login">
    <h1>Entrar a EVA</h1>
    <div className="stack portal-links">
      <Link href="/business"><Icon name="grid" /> Login Business</Link>
      <Link href="/employee"><Icon name="people" /> Login Employee</Link>
    </div>
  </div></main></>;
}
