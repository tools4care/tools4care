import { describe, expect, it } from "vitest";
import { exactCodeMatches, hasExactCodeMatch, isCodeLikeSearch, scoreProductRow } from "./productSearch";

describe("isCodeLikeSearch", () => {
  it("does not treat a brand/product name with one incidental digit as a barcode", () => {
    // Regression: "level 3" (a real brand) was compacted to "level3" and
    // misclassified as SKU-like, so the search only matched product codes
    // starting with "3" instead of the actual brand.
    expect(isCodeLikeSearch("level 3")).toBe(false);
    expect(isCodeLikeSearch("3D Blonde")).toBe(false);
    expect(isCodeLikeSearch("babyliss")).toBe(false);
  });

  it("still treats real barcodes and SKU-style codes as code-like", () => {
    expect(isCodeLikeSearch("038276009144")).toBe(true); // pure-digit barcode
    expect(isCodeLikeSearch("ABC123")).toBe(true); // half-digit SKU
    expect(isCodeLikeSearch("SL1500")).toBe(true);
  });

  it("ignores short or empty terms", () => {
    expect(isCodeLikeSearch("")).toBe(false);
    expect(isCodeLikeSearch("V05")).toBe(false);
  });

  it("does not let incidental digits create unrelated text matches", () => {
    const unrelated = { productos: { codigo: "300123", nombre: "Modin Cream Anti", marca: "Modin" } };
    expect(scoreProductRow(unrelated, "fx3")).toBe(null);
    expect(scoreProductRow(unrelated, "level 3")).toBe(null);
    expect(scoreProductRow({ productos: { codigo: "L3-001", nombre: "Level 3 Styling Gel", marca: "Level 3" } }, "level 3")).not.toBe(null);
  });
});

describe("exactCodeMatches", () => {
  it("returns every row sharing the same code, not just the first one", () => {
    // Same barcode printed on two different products (generic/import items)
    // must never be silently collapsed to a single match.
    const rows = [
      { producto_id: "a", codigo: "6820251029018", nombre: "CARBON COM" },
      { producto_id: "b", codigo: "6820251029018", nombre: "NANO SPRAY MACHINE F8" },
      { producto_id: "c", codigo: "000000000111", nombre: "Unrelated" },
    ];
    const matches = exactCodeMatches(rows, "6820251029018");
    expect(matches.map((r) => r.producto_id)).toEqual(["a", "b"]);
    expect(hasExactCodeMatch(rows, "6820251029018")).toBe(true);
  });

  it("returns a single-item array when only one product has the code", () => {
    const rows = [{ producto_id: "a", codigo: "123456789012", nombre: "Solo" }];
    expect(exactCodeMatches(rows, "123456789012")).toHaveLength(1);
  });

  it("returns an empty array when nothing matches", () => {
    const rows = [{ producto_id: "a", codigo: "123456789012", nombre: "Solo" }];
    expect(exactCodeMatches(rows, "999999999999")).toEqual([]);
    expect(hasExactCodeMatch(rows, "999999999999")).toBe(false);
  });
});
