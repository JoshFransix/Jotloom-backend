/** Postgres sends bigint as text. Counters stay far below the safe limit. */
export const bigintAsNumber = {
  to: (value?: number) => value,
  from: (value: string) => Number(value),
};
