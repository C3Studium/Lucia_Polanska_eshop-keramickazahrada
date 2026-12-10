/**
 * Jest jen pro e-mailovou službu (`src/lib/email/__tests__`, 5. 12. 2026).
 *
 * Testy šablon přešly z backendu i s jeho nastavením (swc, `*.unit.spec.tsx`,
 * `renderToStaticMarkup` z react-dom). Ostatní testy storefrontu běží
 * dál přes `node --test` — tady se nesbírají.
 *
 *     pnpm test:email
 */
module.exports = {
  testEnvironment: "node",
  roots: ["<rootDir>/src/lib/email"],
  testMatch: ["**/__tests__/**/*.unit.spec.[jt]s?(x)"],
  transform: {
    "^.+\.[jt]sx?$": [
      "@swc/jest",
      {
        jsc: {
          parser: { syntax: "typescript", tsx: true },
          transform: { react: { runtime: "automatic" } },
        },
        module: { type: "commonjs" },
      },
    ],
  },
  moduleFileExtensions: ["js", "jsx", "ts", "tsx", "json"],
  moduleNameMapper: { "^@lib/(.*)$": "<rootDir>/src/lib/$1" },
}
