import Link from "next/link";

export function EvaBrand() {
  return <Link className="brand eva-brand" href="/">
    <img className="eva-business-icon" src="/eva-mark.svg" width={32} height={32} alt="" />
    <span className="eva-business-wordmark">EVA Business</span>
  </Link>;
}
