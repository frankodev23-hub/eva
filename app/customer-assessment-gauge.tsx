import type { ReactNode } from "react";
import styles from "./customer-card.module.css";

const palette = ["#dc2626", "#ea580c", "#ca8a04", "#65a30d", "#16a34a", "#047857"];

type Band = readonly [number, string, string];

export function assessmentColor(score:number|null,bands:readonly Band[]){
  if(score==null||!Number.isFinite(score)||score<0||score>100)return undefined;
  const i=[...bands].sort(([a],[b])=>a-b).filter(([from])=>score>=from).length-1;
  return palette[i];
}

export function ScoreGauge({ score, bands, label }: {
  score: number | null | undefined;
  bands: readonly Band[];
  label: string;
}) {
  const points = score != null && Number.isFinite(score) && score >= 0 && score <= 100 ? score : null;
  const ordered = [...bands].sort(([a], [b]) => a - b);
  const classification = points == null ? null : [...ordered].reverse().find(([from]) => points >= from)?.[1];
  const angle = points == null ? null : Math.PI - points * Math.PI / 100;
  const track = "M 20 109 A 90 90 0 0 1 200 109";
  return <figure className={styles.assessmentGauge} aria-label={label}>
    <svg viewBox="0 0 220 126" className="w-full" aria-hidden="true">
      <path d={track} fill="none" stroke="var(--chrome-border, #e2e8f0)" strokeWidth="16"/>
      {points != null && ordered.map(([from], index) => {
        const to = ordered[index + 1]?.[0] ?? 100;
        return <path key={from} d={track} pathLength="100" fill="none" stroke={palette[index]}
          strokeWidth="16" strokeDasharray={`${to - from - 0.65} 100`} strokeDashoffset={-from}/>;
      })}
      {angle != null && <g className="text-foreground">
        <line x1={110} y1={109} x2={110 + 74 * Math.cos(angle)} y2={109 - 74 * Math.sin(angle)}
          stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"/>
        <circle cx="110" cy="109" r="4" fill="currentColor"/>
      </g>}
      <text x="18" y="125" fill="var(--chrome-muted, #475569)" fontSize="10" textAnchor="middle">0</text>
      <text x="201" y="125" fill="var(--chrome-muted, #475569)" fontSize="10" textAnchor="middle">100</text>
    </svg>
    <figcaption className={styles.assessmentCaption}>
      {points != null && <strong className={styles.assessmentPoints}>{points}<span className="sr-only"> de 100</span></strong>}
      <span className="text-sm font-medium">{classification ?? "Información insuficiente"}</span>
    </figcaption>
  </figure>;
}

export function AssessmentFactor({ name, points, weight, contribution, description }: {
  name: string; points?: number | null; weight?: number; contribution?: number; description?: ReactNode;
}) {
  const available = points != null && Number.isFinite(points);
  return <li className="grid min-w-0 gap-1 py-2">
    <div className="flex flex-wrap items-baseline justify-between gap-x-2 text-xs">
      <span className="font-medium">{name}</span>
      <span className="text-muted-foreground tabular-nums">
        {weight != null && <>{weight}% · </>}{available ? `${points.toLocaleString("es", { maximumFractionDigits: 1 })}/100` : "Sin evidencia"}
        {contribution != null && <> · {contribution.toLocaleString("es", { maximumFractionDigits: 1 })} pts ponderados</>}
      </span>
    </div>
    {available && <div className="h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden="true">
      <div className="h-full rounded-full bg-primary" style={{width: `${Math.max(0, Math.min(100, points))}%`}}/>
    </div>}
    {description && <details className="text-xs text-muted-foreground"><summary className="cursor-pointer">Criterio de evaluación</summary>{description}</details>}
  </li>;
}

export function AssessmentHistory({ label, values }: {
  label: string;
  values: { day: string; score: number | null }[];
}) {
  const points = values.flatMap(({day,score}) => {
    const time = Date.parse(day);
    return Number.isFinite(time) && score != null && Number.isFinite(score) && score>=0 && score<=100
      ? [{day,score,time}] : [];
  }).sort((a,b)=>a.time-b.time);
  if (!points.length) return <p className="text-sm text-muted-foreground">Todavía no hay evaluaciones registradas.</p>;
  const min=points[0].time, span=points[points.length-1].time-min;
  const plotted=points.map(p=>({...p,x:span?16+288*(p.time-min)/span:160,y:110-p.score}));
  return <figure className={styles.assessmentHistory} aria-label={label}>
    <svg viewBox="0 0 320 116" className="w-full text-primary" aria-hidden="true">
      {[10,60,110].map(y=><line key={y} x1="16" x2="304" y1={y} y2={y} stroke="currentColor" className="text-border"/>)}
      {plotted.length>1&&<polyline points={plotted.map(p=>`${p.x},${p.y}`).join(" ")} fill="none" stroke="currentColor" strokeWidth="2"/>}
      {plotted.map((p,index)=><circle key={index} cx={p.x} cy={p.y} r="3" fill="currentColor"><title>{`${p.day} · ${p.score}`}</title></circle>)}
    </svg>
    <figcaption className="text-xs text-muted-foreground">
      {points.length===1?"Solo hay una evaluación registrada.":`${points[0].day} a ${points[points.length-1].day}`}
    </figcaption>
    <details className="text-xs">
      <summary className="cursor-pointer">Ver puntos registrados</summary>
      <ul className="my-1 space-y-1">{points.map((p,index)=><li key={index}>{p.day} · {p.score}/100</li>)}</ul>
    </details>
  </figure>;
}
