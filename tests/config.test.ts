import { afterEach, describe, expect, it, vi } from "vitest";
import { refreshMinutes } from "@/lib/config";

afterEach(() => vi.restoreAllMocks());

describe("refreshMinutes", () => {
  it("defaults to 30 when unset or blank, without warning", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(refreshMinutes(undefined)).toBe(30);
    expect(refreshMinutes("  ")).toBe(30);
    expect(warn).not.toHaveBeenCalled();
  });

  it("accepts values from 5 to 1440", () => {
    expect(refreshMinutes("5")).toBe(5);
    expect(refreshMinutes("90")).toBe(90);
    expect(refreshMinutes("1440")).toBe(1440);
  });

  it("warns and uses the default for anything else", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const bad = ["abc", "0", "-10", "4", "1441", "100000", "30m", "Infinity"];
    for (const v of bad) expect(refreshMinutes(v)).toBe(30);
    expect(warn).toHaveBeenCalledTimes(bad.length);
  });
});
