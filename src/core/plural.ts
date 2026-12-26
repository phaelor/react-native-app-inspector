/** `1 key`, `2 keys`. */
export const plural = (n: number, noun: string): string =>
  `${n} ${noun}${n === 1 ? '' : 's'}`;
