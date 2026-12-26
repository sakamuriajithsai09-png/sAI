import { describe, expect, it } from "vitest";
import { buildMemoryInstruction } from "../../supabase/functions/_shared/memory";

describe("Cloud chat memory context", () => {
  it("is empty without memories", () => {
    expect(buildMemoryInstruction([])).toBe("");
  });
  it("includes saved memories on one line each", () => {
    const text = buildMemoryInstruction([
      { category: "Preference", memory_value: "Prefers\nmetric units" },
    ]);
    expect(text).toContain("Prefers metric units");
    expect(text.split("\n")).toHaveLength(2);
  });
  it("stays bounded", () => {
    const many = Array.from({ length: 100 }, () => ({
      category: "Fact",
      memory_value: "x".repeat(2000),
    }));
    expect(buildMemoryInstruction(many).length).toBeLessThan(4500);
  });
});
