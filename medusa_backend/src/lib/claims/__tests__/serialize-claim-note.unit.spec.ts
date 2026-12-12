import { serializeClaim } from "../context"

/** Poznámka majitelky k vyřízení jde zákazníkovi i na stránku objednávky (12. 12. 2026). */
describe("serializeClaim — poznámka k vyřízení", () => {
  it("ukáže poznámku majitelky jen u vyřízené žádosti, vnitřní poznámky ne", () => {
    expect(serializeClaim({ id: "rr_1", status: "resolved", resolution_note: "Posíláme nový hrnek." }).resolution_note).toBe("Posíláme nový hrnek.")
    expect(serializeClaim({ id: "rr_1", status: "approved", resolution_note: "Posíláme nový hrnek." }).resolution_note).toBeNull()
    expect(
      serializeClaim({ id: "rr_1", status: "resolved", resolution_note: "Objednávka neodešla a nebylo nic zaplaceno — není co vracet; zbývá zrušit objednávku." }).resolution_note
    ).toBeNull()
  })
})
