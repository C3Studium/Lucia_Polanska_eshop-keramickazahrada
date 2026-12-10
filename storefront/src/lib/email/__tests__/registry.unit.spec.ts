import fs from "node:fs"
import path from "node:path"
import { EMAIL_TEMPLATE_IDS } from "../registry"
import { DEFAULT_SUBJECTS_CS } from "../subjects"

/**
 * Backend a storefront musí znát tytéž šablony (5. 12. 2026): backend posílá
 * id, storefront podle nich kreslí (`registry.ts`). A kopie manifestu právních
 * dokumentů pro e-maily musí být shodná s backendovou (všechny píše
 * `pnpm legal:build` / `legal:upload`).
 *
 * Keramická zahrada (10. 12. 2026): Medusa je v `medusa_backend/` a id drží
 * v `enum EmailTemplates` (`modules/resend/service.ts`); Rust (`backend/`)
 * čte manifest z `backend/assets/`.
 */
const REPO = path.resolve(__dirname, "..", "..", "..", "..", "..")

describe("šablony a manifest se storefrontem a backendem nerozejdou", () => {
  it("backend posílá jen id, která storefront umí, a naopak", () => {
    const source = fs.readFileSync(path.join(REPO, "medusa_backend", "src", "modules", "resend", "service.ts"), "utf8")
    const block = source.slice(source.indexOf("export enum EmailTemplates {"))
    const body = block.slice(0, block.indexOf("\n}"))
    const backendIds = Array.from(body.matchAll(/^\s+[A-Z_]+ = "([a-z-]+)",?\r?$/gm)).map((match) => match[1])
    expect(backendIds.length).toBeGreaterThan(50)
    expect([...backendIds].sort()).toEqual([...EMAIL_TEMPLATE_IDS].sort())
  })

  it("každá šablona má český předmět", () => {
    for (const id of EMAIL_TEMPLATE_IDS) {
      expect(DEFAULT_SUBJECTS_CS[id]).toEqual(expect.any(String))
    }
  })

  it("manifest právních dokumentů pro e-maily = manifest Medusy i Rustu", () => {
    const read = (...parts: string[]) => JSON.parse(fs.readFileSync(path.join(REPO, ...parts), "utf8"))
    const email = read("storefront", "src", "lib", "email", "shared", "legal-manifest.json")
    expect(email).toEqual(read("medusa_backend", "src", "lib", "legal", "legal-manifest.json"))
    expect(email).toEqual(read("backend", "assets", "legal-manifest.json"))
  })
})
