// הלוגו "עיגול מרווה": הסמל ולידו השם. "יוגה עם" בחום־דיו, "ליאור" בטרקוטה.
export function BrandWord({ as: Tag = "span" }: { as?: "span" | "p" }) {
  return <Tag className="brand-word">יוגה עם <b>ליאור</b></Tag>;
}

export function AppHeader() {
  return (
    <header className="app-header">
      <img src="/logo-sage.svg" alt="" width={42} height={42} />
      <BrandWord />
    </header>
  );
}
