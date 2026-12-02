"use client";

import { useEffect } from "react";

export default function Page() {
  useEffect(() => {
    window.location.replace("/business" + window.location.search + window.location.hash);
  }, []);
  return <main><p role="status">Abriendo Business Login…</p></main>;
}
