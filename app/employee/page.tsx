"use client";

import { useEffect } from "react";
import { LoadingSkeleton } from "../executive-components";

export default function Page() {
  useEffect(() => {
    window.location.replace("/business" + window.location.search + window.location.hash);
  }, []);
  return <main className="executive-access">
    <section className="login eva-signin">
      <img src="/eva-mark.svg" width={44} height={44} alt="EVA Business"/>
      <LoadingSkeleton>Abriendo el acceso a EVA…</LoadingSkeleton>
    </section>
  </main>;
}
