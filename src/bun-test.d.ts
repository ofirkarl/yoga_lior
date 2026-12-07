// טיפוסים מינימליים ל-bun:test, כדי ש-tsc יעבור בלי להתקין את @types/bun.
// הבדיקות רצות עם: bun test src/admin
declare module "bun:test" {
  export function test(name: string, fn: () => void | Promise<void>): void;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  export function expect(value: unknown): any;
}
