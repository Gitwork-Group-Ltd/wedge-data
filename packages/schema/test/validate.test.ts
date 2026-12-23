import { describe, expect, it } from "vitest";
import { checkFieldValue, checkMappedLength, strokeIndexPatternOk, validateCourse, type CourseCard } from "../src/index.js";

/** Fictional 9-hole card. No real course. */
function nineHoleCard(): CourseCard {
  const pars = [4, 3, 5, 4, 4, 3, 4, 5, 4]; // 36
  const sis = [3, 9, 1, 5, 7, 8, 4, 2, 6];
  const lengths = [380, 160, 500, 360, 400, 150, 340, 480, 390]; // 3160
  return {
    holes_count: 9,
    par_total: 36,
    tee_sets: [{ id: "t1", name: "Fictional White", par_total: 36, length_total: 3160, unit: "yards", course_rating: 35.5, slope_rating: 120 }],
    holes: pars.map((par, i) => ({
      number: i + 1,
      par,
      tees: [{ tee_set_id: "t1", par: null, stroke_index: sis[i]!, length: lengths[i]!, unit: "yards" as const }],
    })),
  };
}

describe("validateCourse", () => {
  it("accepts a consistent card", () => {
    expect(validateCourse(nineHoleCard())).toEqual([]);
  });

  it("blocks duplicate hole numbers", () => {
    const c = nineHoleCard();
    c.holes[1]!.number = 1;
    expect(validateCourse(c).map((i) => i.code)).toContain("HOLE_NUMBER_DUPLICATE");
  });

  it("blocks par total mismatch", () => {
    const c = nineHoleCard();
    c.par_total = 35;
    const issues = validateCourse(c);
    expect(issues.find((i) => i.code === "PAR_TOTAL_MISMATCH")?.severity).toBe("error");
  });

  it("blocks duplicate stroke indexes", () => {
    const c = nineHoleCard();
    c.holes[0]!.tees[0]!.stroke_index = 1;
    expect(validateCourse(c).map((i) => i.code)).toContain("SI_DUPLICATE");
  });

  it("accepts 9-hole odd and even stroke index conventions", () => {
    expect(strokeIndexPatternOk([1, 3, 5, 7, 9, 11, 13, 15, 17], 9)).toBe(true);
    expect(strokeIndexPatternOk([18, 2, 4, 6, 8, 10, 12, 14, 16], 9)).toBe(true);
    expect(strokeIndexPatternOk([1, 2, 3, 4, 5, 6, 7, 8, 9], 9)).toBe(true);
    expect(strokeIndexPatternOk([1, 2, 3, 4, 5, 6, 7, 8, 10], 9)).toBe(false);
  });

  it("requires 1..18 for 18 holes", () => {
    const ok = Array.from({ length: 18 }, (_, i) => i + 1);
    expect(strokeIndexPatternOk(ok, 18)).toBe(true);
    expect(strokeIndexPatternOk([...ok.slice(0, 17), 19], 18)).toBe(false);
  });

  it("blocks slope outside 55 to 155", () => {
    const c = nineHoleCard();
    c.tee_sets[0]!.slope_rating = 160;
    expect(validateCourse(c).find((i) => i.code === "SLOPE_RANGE")?.severity).toBe("error");
    c.tee_sets[0]!.slope_rating = 55;
    expect(validateCourse(c).find((i) => i.code === "SLOPE_RANGE")).toBeUndefined();
  });

  it("warns on implausible hole length", () => {
    const c = nineHoleCard();
    c.holes[1]!.tees[0]!.length = 420; // par 3
    c.tee_sets[0]!.length_total = 3420;
    const issue = validateCourse(c).find((i) => i.code === "HOLE_LENGTH_UNUSUAL");
    expect(issue?.severity).toBe("warning");
  });

  it("blocks tee total that disagrees with hole lengths", () => {
    const c = nineHoleCard();
    c.tee_sets[0]!.length_total = 3400;
    expect(validateCourse(c).map((i) => i.code)).toContain("TEE_LENGTH_TOTAL_MISMATCH");
  });

  it("treats missing values as missing, not zero", () => {
    const c = nineHoleCard();
    c.holes.forEach((h) => (h.par = null));
    const codes = validateCourse(c).map((i) => i.code);
    expect(codes).not.toContain("PAR_TOTAL_MISMATCH");
  });

  it("compares metres in yards", () => {
    const c = nineHoleCard();
    c.holes[2]!.tees[0]!.length = 457; // ~500 yards
    c.holes[2]!.tees[0]!.unit = "metres";
    const issues = validateCourse(c);
    expect(issues.map((i) => i.code)).toContain("UNIT_MIXED");
    expect(issues.map((i) => i.code)).not.toContain("TEE_LENGTH_TOTAL_MISMATCH");
  });
});

describe("checkMappedLength", () => {
  it("is a warning beyond 25 yards and silent within", () => {
    expect(checkMappedLength(1, 400, 420, "White")).toBeNull();
    expect(checkMappedLength(1, 400, 430, "White")?.severity).toBe("warning");
  });
});

describe("checkFieldValue", () => {
  it("rejects zero and empty values", () => {
    expect(checkFieldValue("course", "holes_count", 0, null).ok).toBe(false);
    expect(checkFieldValue("venue", "name", "", null).ok).toBe(false);
  });
  it("needs a unit on lengths and refuses one elsewhere", () => {
    expect(checkFieldValue("hole_tee", "length", 350, null).ok).toBe(false);
    expect(checkFieldValue("hole_tee", "length", 350, "yards").ok).toBe(true);
    expect(checkFieldValue("hole_tee", "par", 4, "yards").ok).toBe(false);
  });
  it("rejects unknown fields", () => {
    expect(checkFieldValue("course", "weather", "sunny", null).ok).toBe(false);
  });
});
