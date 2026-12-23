// Both surfaces render an observed balance, never a reconstructed debt.
export function observedBalance(current: unknown, previous: unknown, at: unknown, currency: unknown, now=Date.now()){
  const parse=(raw:unknown)=>{
    if(typeof raw!=="number" && typeof raw!=="string")return null;
    const s=String(raw).replace(/[$,]/g,"").trim();
    return s && Number.isFinite(Number(s)) ? Number(s) : null;
  };
  const date=typeof at==="string"?Date.parse(at):NaN;
  const official=parse(current);
  const value=official??parse(previous);
  if(value===null || !Number.isFinite(date) || date>now || (currency && currency!=="USD"))return null;
  return {value, date, provisional:official===null || now-date>1800000};
}
