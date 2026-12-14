export function accumulateCommercialPeriods(periods, cumulative) {
  let sum = 0;
  return [...periods].sort((a, b) => a.period.localeCompare(b.period)).map((point) => {
    const cents = Number(point.cents);
    sum += cents;
    return { ...point, cents, value: cumulative ? sum : cents };
  });
}
