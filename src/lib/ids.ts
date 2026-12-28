export function createId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 9);
  const stamp = Date.now().toString(36).slice(-4);
  return `${prefix}_${rand}${stamp}`;
}

export function fnv1a32Number(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function fnv1a32(input: string): string {
  return fnv1a32Number(input).toString(36);
}
