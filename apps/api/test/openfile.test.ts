import { describe, expect, it } from "vitest";
import { checkVenueRows } from "../src/services/imports.js";
// @ts-expect-error plain script
import { openFile, tidy } from "../scripts/open-file.mjs";
// @ts-expect-error plain script
import { choose } from "../scripts/venues-file.mjs";

// Every site here is made up.
const fr = (inst_numero: string, equip_type_code: string, more: object = {}) => ({ inst_numero, equip_type_code, inst_nom: "GOLF DE LA FICTION", inst_adresse: "1 RUE INVENTÉE", inst_cp: "00000", new_name: "Testville", reg_nom: "Nulle-Part", inst_hs_bool: "Non", equip_coordonnees: { lat: 0.1, lon: 0.2 }, equip_service_date: "1990", equip_url: null, ...more });

describe("open lists of venues", () => {
  it("puts a French venue back together from its lines", () => {
    const { file, left } = openFile("france", [
      fr("I1", "1202"), fr("I1", "1204", { equip_service_date: "1985" }), fr("I1", "1205", { equip_service_date: "1970" }),
      fr("I2", "1205"), fr("I3", "1202", { inst_hs_bool: "Oui" }),
      ...["1202", "1202", "1202"].map((c) => fr("I4", c)),
    ], "2026-12-23");
    const [a, b, ...rest] = file.venues[0].rows;
    expect(rest).toEqual([]);
    expect(a).toEqual({ id: { system: "data_es", value: "I1" }, values: { name: "Golf de la Fiction", country_code: "FR", latitude: 0.1, longitude: 0.2, address: "1 Rue Inventée", locality: "Testville", region: "Nulle-Part", postcode: "00000", holes_total: 27, opened_year: 1985, driving_range: "yes" } });
    expect(b.values.holes_total).toBeUndefined();
    expect(left).toEqual({ "no 9 or 18 hole course": 2 });
    expect(checkVenueRows(file.venues[0].rows)).toHaveLength(2);
  });

  it("takes holes and range from Finland, and never a mobile number", () => {
    const l = { sportsPlaceId: 1, name: "Keksitty Golf", type: { name: "Golf course" }, properties: { holesCount: 18, range: true }, phoneNumber: "040 1234567", www: "keksitty.example", constructionYear: 1999, location: { coordinates: { wgs84: { lat: 0.3, lon: 0.4 } }, city: { name: "Testilä" } } };
    const { file } = openFile("finland", [l, { ...l, sportsPlaceId: 2, type: { name: "Golf training area" } }], "2026-12-23");
    expect(file.venues[0].rows).toEqual([{ id: { system: "lipas", value: "1" }, values: { name: "Keksitty Golf", country_code: "FI", latitude: 0.3, longitude: 0.4, locality: "Testilä", website: "https://keksitty.example/", holes_total: 18, opened_year: 1999, driving_range: "yes" } }]);
  });

  it("puts a Finnish club's courses together, and leaves its neighbours alone", () => {
    const l = (sportsPlaceId: number, name: string, holesCount: number, lat: number, www = "https://keksitty.example/") => ({ sportsPlaceId, name, type: { name: "Golf course" }, properties: { holesCount }, www, location: { coordinates: { wgs84: { lat, lon: 0.4 } }, city: { name: "Testilä" } } });
    const { file, left } = openFile("finland", [
      l(1, "Keksitty Golf Pikku", 9, 0.3), l(2, "Keksitty Golf Iso", 18, 0.31, "http://www.keksitty.example/iso"),
      l(3, "Toinen Golf", 18, 0.3), // the same website, but nothing of the name
      l(4, "Keksitty Golf Kaukana", 18, 0.5), // too far off to be the same place
      l(5, "Kuvitteellinen Golf / Golf course", 18, 0.7, "https://kuvitteellinen.example/"),
    ], "2026-12-23");
    expect(file.venues[0].rows.map((r: { id: { value: string }; values: Record<string, unknown> }) => [r.id.value, r.values.name, r.values.holes_total])).toEqual([["2", "Keksitty Golf", 27], ["3", "Toinen Golf", 18], ["4", "Keksitty Golf Kaukana", 18], ["5", "Kuvitteellinen Golf", 18]]);
    expect(left).toEqual({ "another course at a club already here": 1 });
  });

  it("doesn't make a club out of a French entry that only says golf", () => {
    const { file } = openFile("france", [fr("I1", "1204", { inst_nom: "GOLF PUBLIC" }), fr("I2", "1202", { inst_nom: "Golf de Fiction" })], "2026-12-23");
    expect(file.venues[0].rows.map((r: { only_known?: true }) => r.only_known)).toEqual([true, undefined]);
    expect(checkVenueRows(file.venues[0].rows)[0]!.only_known).toBe(true);
  });

  it("only uses Wikidata for venues another list has, and leaves out closed ones", () => {
    const b = (q: string, name: string, lat: number, more: object = {}) => ({ i: { value: `http://x/${q}` }, iLabel: { value: name }, cc: { value: "GB" }, coord: { value: `Point(0.5 ${lat})` }, start: { value: "1901-01-01T00:00:00Z" }, ...more });
    const known = [{ name: "Fictional Heath Golf Club", lat: 1, lon: 0.5 }, { name: "Imaginary Downs", lat: 2, lon: 0.5 }];
    const { file, left } = openFile("wikidata", { results: { bindings: [
      b("Q1", "Fictional Heath", 1, { archLabel: { value: "B Madeup" } }), b("Q1", "Fictional Heath", 1, { archLabel: { value: "A Madeup" } }),
      b("Q2", "Imaginary Downs", 2, { end: { value: "1950" } }), b("Q3", "Nowhere Links", 5), b("Q4", "Q4", 1),
    ] } }, "2026-12-23", known);
    expect(file.venues[0].rows).toEqual([{ id: { system: "wikidata", value: "Q1" }, values: { name: "Fictional Heath", country_code: "GB", latitude: 1, longitude: 0.5, opened_year: 1901, designer: "A Madeup, B Madeup" }, only_known: true }]);
    expect(left).toEqual({ closed: 1, "not on the worldwide list": 1, "no single name, country and place": 1 });
  });

  it("tells a course from a practice range in Japanese and Korean", () => {
    const r = (id: string, name: string, country: string) => ({ id, name, country, lat: Number(id), lon: 0.5, confidence: 0.9, status: "open", from: ["meta"] });
    const { kept } = choose([r("1", "架空カントリークラブ", "JP"), r("2", "架空ゴルフ練習場", "JP"), r("3", "가상 컨트리클럽", "KR"), r("4", "가상스크린골프", "KR"), r("5", "가상CC", "KR")]);
    expect(kept.map((k: { name: string }) => k.name)).toEqual(["架空カントリークラブ", "가상 컨트리클럽", "가상CC"]);
  });

  it("leaves names that aren't shouted alone", () => expect([tidy("Golf Club d'Essai"), tidy("GOLF D'ESSAI"), tidy("UGOLF")]).toEqual(["Golf Club d'Essai", "Golf d'Essai", "Ugolf"]));

  it("finds the middle of a Utah course and joins the courses of one resort", () => {
    const box = (x: number, y: number) => ({ type: "Polygon", coordinates: [[[x, y], [x + 0.02, y], [x + 0.02, y + 0.01], [x, y + 0.01], [x, y]]] });
    const f = (NAME: string, Holes: number, x: number) => ({ properties: { NAME, City: "Testville", Holes, Par: 72 }, geometry: box(x, 1) });
    const rows = openFile("utah", { features: [f("Fictional Peak - East Course", 18, 2), f("Fictional Peak - West Course", 9, 3), f("Made-up Mesa", 18, 4)] }, "2026-12-23").file.venues[0].rows;
    expect(rows.map((r: any) => [r.values.name, r.values.holes_total, r.values.longitude, r.values.latitude])).toEqual([["Fictional Peak", 27, 2.01, 1.005], ["Made-up Mesa", 18, 4.01, 1.005]]);
  });

  it("leaves out what isn't a course in British Columbia and Mexico", () => {
    const b = (SOURCE_DATA_ID: string, FACILITY_NAME: string) => ({ properties: { SOURCE_DATA_ID, FACILITY_NAME, LATITUDE: 1, LONGITUDE: 2, STREET_ADDRESS: "1 Nowhere Rd", LOCALITY: "Testville" } });
    expect(openFile("bc", { features: [b("1", "Fictional Golf Course & Academy"), b("2", "Fictional Driving Range")] }, "2026-12-23").file.venues[0].rows.map((r: any) => r.id.value)).toEqual(["1"]);
    const m = (clee: string, nom_estab: string, latitud: string, more = {}) => ({ clee, nom_estab, codigo_act: "713910", latitud, longitud: "2", nom_vial: "NINGUNO", localidad: "Testville   ", www: "WWW.FICTICIO.EXAMPLE", ...more });
    const { file, left } = openFile("mexico", [m("a", "CLUB DE GOLF DEL FICTICIO S.A. DE C.V", "1"), m("b", "CLUB DE GOLF DEL FICTICIO", "1.001"), m("c", "TALLER DE CLUB DE GOLF", "1"), m("d", "CAMPO DE GOLF", "5"), m("e", "CLUB CAMPESTRE INVENTADO", "9", { www: "WWW.INVENTADO", nom_vial: "CALLE FALSA", numero_ext: "12" })], "2026-12-23");
    expect(file.venues[0].rows.map((r: any) => r.values)).toEqual([
      { name: "Club de Golf del Ficticio", country_code: "MX", latitude: 1, longitude: 2, locality: "Testville", website: "https://www.ficticio.example/" },
      { name: "Club Campestre Inventado", country_code: "MX", latitude: 9, longitude: 2, address: "Calle Falsa 12", locality: "Testville" },
    ]);
    expect(Object.values(left)).toEqual([1, 1, 1]);
  });

  it("adds up holes in Victoria, and only for venues another list has", () => {
    const v = { "Facility ID": "X1", "Facility Name": "Fictional Bay Golf Club", Latitude: "-37", Longitude: "145", "Sports Played": "Golf", "Field/Surface Type": "12 Hole Course - Public, 9 Hole Course - Public", "Street #": "", "Street Name": "Nowhere", "Street Type": "Road", "Suburb/Town": "TESTVILLE", Pcode: "0000" };
    const { file } = openFile("victoria", [v, { ...v, "Facility ID": "X2", "Field/Surface Type": "Grass" }, { ...v, "Facility ID": "X3", Latitude: "-377" }], "2026-12-23");
    expect(file.venues[0].rows.map((r: any) => [r.values.holes_total, r.only_known, r.values.locality])).toEqual([[21, true, "Testville"], [undefined, true, "Testville"]]);
    expect(checkVenueRows(file.venues[0].rows)).toHaveLength(2);
  });

  it("reads the Quebec and Basque tourism lists", () => {
    const q = { IdentifiantUnique: "Q1", NomEtablissement: "Club de golf Fictif / Golf", TypeEtablissement: "Golf", NumeroVoie: "1, rue Inventée", Municipalite: "Testville", CodePostal: "z9z9z9", Latitude: "1.5", Longitude: " -2.5", TelephonePrincipal: "555 010-0000", SiteInternet: "http://fictif.example" };
    const quebec = openFile("quebec", [q, { ...q, NomEtablissement: "Circuit de disque golf" }, { ...q, TypeEtablissement: "Plage" }], "2026-12-23").file.venues[0].rows;
    expect(quebec).toEqual([{ id: { system: "quebec_tourism", value: "Q1" }, values: { name: "Club de golf Fictif", country_code: "CA", latitude: 1.5, longitude: -2.5, address: "1, rue Inventée", locality: "Testville", region: "Québec", postcode: "Z9Z 9Z9", phone: "5550100000", website: "http://fictif.example/" } }]);
    const e = { documentName: "Golf Inventado", sportType: "Campo de golf", municipality: "Testville", territory: "Bizkaia", phone: "940 000 000", address: "s/n", web: "", latwgs84: "1", lonwgs84: "2", dataXML: "https://example.test/12_openData.xml" };
    const basque = openFile("basque", [e, { ...e, municipality: "", phone: "" }], "2026-12-23").file.venues[0].rows;
    expect(basque.map((r: any) => [r.id.value, r.values.name, r.values.website])).toEqual([["12", "Golf Inventado", undefined]]);
    const c = { ref_ins: "17", municipi: "Lloc Inventat, el", instal_laci: "CLUB DE GOLF INVENTAT (P", latitud: "42.1", longitud: "1.5" };
    const cat = openFile("catalonia", [c, { ...c, instal_laci: "MINI-GOLF INVENTAT" }, { ...c, instal_laci: "GOLF VELL (FORA DE SERVEI)" }, { ...c, instal_laci: "CLUB DE TENNIS INVENTAT" }], "2026-12-26").file.venues[0].rows;
    expect(cat.map((r: any) => r.values)).toEqual([{ name: "Club de Golf Inventat", country_code: "ES", latitude: 42.1, longitude: 1.5, locality: "El Lloc Inventat", region: "Catalonia" }]);
    expect(checkVenueRows([...quebec, ...basque])).toHaveLength(2);
  });
});
