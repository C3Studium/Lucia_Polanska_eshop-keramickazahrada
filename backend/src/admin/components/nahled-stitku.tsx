import { A6, prvkyStitku, type PrazdnyStitek, type Prvek } from "../../lib/shipping-label/blank-layout";
import { OBRAZKY_STITKU } from "../../lib/shipping-label/blank-images";

/**
 * Náhled prázdného štítku (stránka Štítky) — kreslí se ze stejného rozložení,
 * ze kterého vzniká PDF, takže ukazuje přesně to, co se vytiskne.
 */
const PrvekNahledu = ({ prvek }: { prvek: Prvek }) => {
  /* PDF má počátek vlevo dole, SVG vlevo nahoře. */
  if (prvek.typ === "cara") {
    return <line x1={prvek.x1} y1={A6.h - prvek.y1} x2={prvek.x2} y2={A6.h - prvek.y2} stroke="#000" strokeWidth={0.6} />;
  }
  if (prvek.typ === "obrazek") {
    return (
      <image
        href={`data:image/png;base64,${OBRAZKY_STITKU[prvek.klic]}`}
        x={prvek.x}
        y={A6.h - prvek.y - prvek.h}
        width={prvek.w}
        height={prvek.h}
        preserveAspectRatio="none"
      />
    );
  }
  const y = A6.h - prvek.y;
  const presahuje = Boolean(prvek.max) && prvek.text.length * prvek.size * 0.52 > (prvek.max ?? 0);
  return (
    <text
      x={prvek.x}
      y={y}
      fontSize={prvek.size}
      fontWeight={prvek.bold ? 700 : 400}
      textAnchor={prvek.zarovnani === "stred" ? "middle" : prvek.zarovnani === "vpravo" ? "end" : "start"}
      transform={prvek.svisle ? `rotate(-90 ${prvek.x} ${y})` : undefined}
      {...(presahuje ? { textLength: prvek.max, lengthAdjust: "spacingAndGlyphs" as const } : {})}
    >
      {prvek.text}
    </text>
  );
};

export const NahledStitku = ({ stitek, index }: { stitek: PrazdnyStitek; index: number }) => (
  /* Papír je bílý i v tmavém vzhledu. */
  <svg
    viewBox={`0 0 ${A6.w} ${A6.h}`}
    role="img"
    aria-label={`Náhled štítku ${index + 1} z ${stitek.parcels.length}`}
    data-testid="nahled-stitku"
    className="shadow-elevation-card-rest block w-full rounded-lg bg-white"
    fontFamily="Arial, 'Liberation Sans', Helvetica, sans-serif"
    fill="#000"
  >
    {prvkyStitku(stitek, index).map((prvek, i) => (
      <PrvekNahledu key={i} prvek={prvek} />
    ))}
  </svg>
);
