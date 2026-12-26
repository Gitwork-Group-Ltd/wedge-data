import { describe, expect, it } from "vitest";
import { cardsAgree, distanceM, keyWords, matchPlaces, nameScore } from "../src/index.js";

const at = (name: string | null, lat = 51.5, lon = -0.5) => ({ name, lat, lon });

describe("names", () => {
  it("knows a club by its English name as well as its own", () => {
    const [theirs, ours] = [at("Kakuu Country Club"), at("架空カントリー倶楽部")];
    expect(matchPlaces(theirs, ours).verdict).toBe("maybe");
    expect(matchPlaces(theirs, { ...ours, english: "Kakuu Country Club" }).verdict).toBe("same");
    expect(matchPlaces(at("Souzou Golf Club", 51.51), { ...ours, english: "Kakuu Country Club" }).verdict).toBe("different");
  });
  it("ignores the words every venue has", () => {
    expect(keyWords("The Fictional Heath Golf & Country Club")).toEqual(["fictional", "heath"]);
    expect(keyWords("The Golf Club")).toEqual(["the", "golf", "club"]);
  });
  it("forgives typing mistakes, word order and spacing", () => {
    expect(nameScore("Fictonal Heath GC", "Fictional Heath Golf Club")).toBeGreaterThan(0.8);
    expect(nameScore("Saint Fiction Links", "St. Fiction's")).toBeGreaterThan(0.8);
    expect(nameScore("Fiction Park", "Park of Fiction")).toBe(1);
    expect(nameScore("London Airlinks", "London Air Links Golf Course")).toBeGreaterThan(0.7);
  });
  it("reads names in other alphabets", () => {
    expect(nameScore("架空カントリークラブ", "架空カントリー倶楽部")).toBe(1);
    expect(nameScore("架空カントリークラブ", "想像ゴルフ倶楽部")).toBeLessThan(0.5);
    expect(nameScore("가상컨트리클럽", "상상골프클럽")).toBeLessThan(0.6);
    expect(nameScore("Østre Fiktiv Golfklubb", "Ostre Fiktiv GK")).toBe(1);
  });
  it("links an exact name pinned at the far end of the course, but not one that names no place", () => {
    expect(matchPlaces(at("Golf de la Fiction"), at("Golf Fiction", 51.523)).verdict).toBe("same");
    expect(matchPlaces(at("The Golf Club"), at("The Golf Club", 51.523)).verdict).not.toBe("same");
  });
  it("keeps different places apart", () => {
    expect(nameScore("Fictional Heath", "Imaginary Downs")).toBeLessThan(0.4);
  });
});

describe("matching", () => {
  it("measures distance", () => expect(distanceM({ lat: 0, lon: 0 }, { lat: 0, lon: 1 })).toBeCloseTo(111195, -2));
  it("links the same name close by, and says why", () => {
    const m = matchPlaces(at("Fictional Heath Golf Club"), at("Fictional Heath", 51.503));
    expect(m.verdict).toBe("same");
    expect(m.reasons).toEqual(["334 m apart", "names 100% alike"]);
  });
  it("never links the same name far away", () => expect(matchPlaces(at("Fictional Heath"), at("Fictional Heath", 52)).verdict).toBe("different"));
  it("asks a person about neighbours with different names, or no name", () => {
    expect(matchPlaces(at("Fictional Heath"), at("Imaginary Downs", 51.502)).verdict).toBe("maybe");
    expect(matchPlaces(at("Fictional Heath"), at(null, 51.502)).verdict).toBe("maybe");
  });
  it("lets the scorecard decide between two courses at one venue", () => {
    const old = [400, 180, 520, 390, 350, 410];
    const near = old.map((y) => y + 20);
    const other = old.map((y) => y - 90);
    expect(cardsAgree(old, near)).toBe(true);
    expect(cardsAgree(old.slice(0, 5), near)).toBeNull();
    expect(matchPlaces({ ...at("Fictional Heath"), lengths: old }, { ...at("Fictional Heath"), lengths: other }).verdict).toBe("maybe");
    expect(matchPlaces({ ...at("Fictional Heath"), lengths: old }, { ...at("The Old Course", 51.505), lengths: near }).verdict).toBe("same");
  });
});
