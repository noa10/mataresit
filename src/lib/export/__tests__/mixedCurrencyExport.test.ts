import { afterEach, describe, expect, it, vi } from "vitest";
import * as XLSX from "xlsx";
import type { Receipt } from "@/types/receipt";
import { exportToCSV } from "../csvExport";
import { exportToExcel } from "../excelExport";
import { exportToPDF } from "../pdfExport";

const sinks = vi.hoisted(() => ({ writeXlsx: vi.fn(), savePdf: vi.fn() }));

vi.mock("xlsx", async (importOriginal) => ({
  ...(await importOriginal<typeof import("xlsx")>()),
  writeFile: sinks.writeXlsx,
}));

vi.mock("jspdf", async (importOriginal) => {
  const actual = await importOriginal<typeof import("jspdf")>();
  return {
    ...actual,
    jsPDF: class extends actual.jsPDF {
      constructor(...args: ConstructorParameters<typeof actual.jsPDF>) {
        super(...args);
        this.save = ((filename: string) => {
          sinks.savePdf(filename, this.output());
          return this;
        }) as typeof this.save;
      }
    },
  };
});

function receipt(id: string, currency: string, total: number): Receipt {
  return {
    id, currency, total,
    merchant: "Fixture shop",
    payment_method: "Card",
    status: "reviewed",
    date: "2026-12-01",
    created_at: "2026-12-01T09:00:00Z",
    updated_at: "2026-12-01T09:00:00Z",
  };
}

const mixed = [
  receipt("fixture-1", "MYR", 10),
  receipt("fixture-2", "MYR", 2.5),
  receipt("fixture-3", "USD", 7),
  receipt("fixture-4", "USD", -1),
  receipt("fixture-5", "SGD", 9.25),
];

afterEach(() => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("mixed currency receipt exports", () => {
  it("writes separate numeric XLSX totals and preserves rows and filters", () => {
    const rows = mixed.map(r => r.id === "fixture-2" ? { ...r, currency: " myr " } : r);
    exportToExcel([...rows, receipt("fixture-6", "", 3)], { filterByPayer: "Fixture payer" });
    const [workbook, filename] = sinks.writeXlsx.mock.calls[0];
    expect(filename).toMatch(/\.xlsx$/);
    const bytes = XLSX.write(workbook, { type: "array", bookType: "xlsx" });
    const copy = XLSX.read(bytes, { type: "array", cellNF: true });
    const summary = XLSX.utils.sheet_to_json<{ Metric: string; Value: number | string }>(copy.Sheets.Summary);
    const values = Object.fromEntries(summary.map(row => [row.Metric, row.Value]));
    expect(values).toMatchObject({
      "Total (MYR)": 12.5, "Total (USD)": 6, "Total (SGD)": 9.25,
      "Total (Unspecified currency)": 3,
      "Applied Filters": "Paid By: Fixture payer",
    });
    expect(values).not.toHaveProperty("Total Amount");
    const row = summary.findIndex(entry => entry.Metric === "Total (MYR)");
    expect(copy.Sheets.Summary[XLSX.utils.encode_cell({ r: row + 1, c: 1 })].z).toBe("#,##0.00");
    const expenses = XLSX.utils.sheet_to_json<{ Currency: string; Total: number }>(copy.Sheets.Receipts);
    expect(expenses.map(({ Currency, Total }) => [Currency, Total])).toEqual([
      ...mixed.map(r => [r.currency, r.total]),
      ["", 3],
    ]);
  });

  it("writes CSV currency codes next to amounts, including a refund", async () => {
    let csvBlob: Blob | undefined;
    vi.stubGlobal("URL", class extends URL {
      static createObjectURL(blob: Blob) { csvBlob = blob; return "blob:fixture"; }
      static revokeObjectURL() { /* synthetic URL */ }
    });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    exportToCSV(mixed);
    expect(csvBlob?.type).toBe("text/csv");
    const csv = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = reject;
      reader.readAsText(csvBlob!);
    });
    expect(csv.split("\n").slice(1).map(row => row.split(",").slice(3, 5))).toEqual(
      mixed.map(r => [`"${r.total}"`, `"${r.currency}"`]),
    );
  });

  it("renders three separate subtotals into real PDF output", () => {
    exportToPDF(mixed);
    const [filename, pdf] = sinks.savePdf.mock.calls[0];
    expect(filename).toMatch(/\.pdf$/);
    expect(pdf).toMatch(/^%PDF-/);
    expect(pdf).toContain("MYR: 12.50");
    expect(pdf).toContain("USD: 6.00");
    expect(pdf).toContain("SGD: 9.25");
    expect(pdf).not.toContain("27.75");
  });
});
