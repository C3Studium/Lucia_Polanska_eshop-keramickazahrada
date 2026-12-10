import fs from "node:fs"
import path from "node:path"
import { EMAIL_TEMPLATE_IDS } from "../registry"
import { DEFAULT_SUBJECTS_CS } from "../subjects"

/**
 * Backend a storefront musí znát tytéž šablony (5. 12. 2026): backend posílá
 * id (`backend/src/modules/resend/templates.ts`), storefront podle nich kreslí
 * (`registry.ts`). A kopie manifestu právních dokumentů pro e-maily musí být
 * shodná s backendovou (obě píše `pnpm legal:build` / `legal:upload`).
 */
const REPO = path.resolve(__dirname, "..", "..", "..", "..", "..")

describe("šablony a manifest se storefrontem a backendem nerozejdou", () => {
  it("backend posílá jen id, která storefront umí, a naopak", () => {
    const source = fs.readFileSync(path.join(REPO, "backend", "src", "modules", "resend", "templates.ts"), "utf8")
    const backendIds = [...source.matchAll(/^\s+[A-Z_]+ = "([a-z-]+)",?$/gm)].map((match) => match[1])
    expect(backendIds.length).toBeGreaterThan(50)
    expect([...backendIds].sort()).toEqual([...EMAIL_TEMPLATE_IDS].sort())
  })

  it("každá šablona má český předmět", () => {
    for (const id of EMAIL_TEMPLATE_IDS) {
      expect(DEFAULT_SUBJECTS_CS[id]).toEqual(expect.any(String))
    }
  })

  it("manifest právních dokumentů pro e-maily = manifest backendu", () => {
    const read = (...parts: string[]) => JSON.parse(fs.readFileSync(path.join(REPO, ...parts), "utf8"))
    expect(read("storefront", "src", "lib", "email", "shared", "legal-manifest.json")).toEqual(
      read("backend", "src", "lib", "legal", "legal-manifest.json")
    )
  })
})
