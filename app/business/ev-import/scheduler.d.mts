export const intervals: Readonly<Record<string,number>>;
export function nextSource(due: Record<string,number>, now:number): string | undefined;
export function nextDue(source:string,now:number,success:boolean):number;
