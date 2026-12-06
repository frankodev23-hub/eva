import Link from "next/link";

export function EvaBrand() {
  return <Link className="brand eva-brand" href="/">
    <img className="eva-business-icon" src="/eva-icon-192.png" width={32} height={32} alt="" />
    <span className="eva-business-wordmark">Eva Business</span>
  </Link>;
}
