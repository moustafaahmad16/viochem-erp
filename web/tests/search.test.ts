import { describe, expect, it } from "vitest";
import { fold, search } from "@/lib/search";
import { productOption } from "@/lib/pick";

const products = [
  productOption({ id: 1, code: "LIN-001", name: "Linalool", casNumber: "78-70-6" }),
  productOption({ id: 2, code: "VAN-002", name: "Vanillin", casNumber: "121-33-5, 8014-42-3" }),
  productOption({ id: 3, code: "GER-003", name: "Geraniol", casNumber: null }),
  productOption({ id: 4, code: "OIL-004", name: "زيت الليمون", casNumber: "8008-56-8" }),
];
const ids = (q: string) => search(products, q).map((o) => o.value);

describe("search window", () => {
  it("finds a product by name, code or any of its CAS numbers", () => {
    expect(ids("lin")).toEqual([1, 2]); // Linalool starts with it, so comes before vaniLLIN
    expect(ids("van-002")).toEqual([2]);
    expect(ids("van002")).toEqual([2]);
    expect(ids("8014-42-3")).toEqual([2]);
    expect(ids("78706")).toEqual([1]);
    expect(ids("")).toEqual([1, 2, 3, 4]);
    expect(ids("nothing like it")).toEqual([]);
  });

  it("needs every word typed, in any order", () => {
    expect(ids("121 vanil")).toEqual([2]);
    expect(ids("121 lina")).toEqual([]);
  });

  it("puts names that start with the text first", () => {
    const opts = [{ value: 1, label: "Methyl Geraniol" }, { value: 2, label: "Geraniol" }];
    expect(search(opts, "geran").map((o) => o.value)).toEqual([2, 1]);
  });

  it("matches Arabic however hamza, ta marbuta, ya and digits are written", () => {
    expect(fold("أحمد")).toBe(fold("احمد"));
    expect(fold("شركة")).toBe(fold("شركه"));
    expect(fold("مصطفى")).toBe(fold("مصطفي"));
    expect(fold("زَيْت")).toBe("زيت");
    expect(ids("ليمون")).toEqual([4]);
    expect(ids("الليمون")).toEqual([4]);
    expect(ids("٨٠٠٨-٥٦-٨")).toEqual([4]);
    const customers = [{ value: 1, label: "شركة الأمل للعطور" }, { value: 2, label: "Al Amal Trading" }];
    expect(search(customers, "امل").map((o) => o.value)).toEqual([1]);
    expect(search(customers, "amal").map((o) => o.value)).toEqual([2]);
  });

  it("looks through a group's name and extra words too", () => {
    const opts = [{ value: "a", label: "مصاريف الكهرباء", group: "مصروفات", keywords: "Electricity" }, { value: "b", label: "الإيجار", group: "مصروفات", keywords: "Rent" }];
    expect(search(opts, "rent").map((o) => o.value)).toEqual(["b"]);
    expect(search(opts, "مصروفات").map((o) => o.value)).toEqual(["a", "b"]);
  });
});
