/** How mobile numbers start, by country. In the US and Canada they look like any other number. */
const MOBILE = { GB: /^(\+?447|07)/, IE: /^(\+?3538|08)/, AU: /^(\+?614|04)/, NZ: /^(\+?642|02)/, ZA: /^(\+?27[678]|0[678])/,
  FR: /^(\+?33[67]|0[67])/, DE: /^(\+?491[567]|01[567])/, ES: /^(\+?34[67]|[67])/, PT: /^(\+?3519|9)/, IT: /^(\+?393|3)/, NL: /^(\+?316|06)/, BE: /^(\+?324|04)/, CH: /^(\+?417|07)/, AT: /^(\+?436|06)/, SE: /^(\+?467|07)/, FI: /^(\+?358(4|50)|04|050)/, NO: /^(\+?47)?[49]\d{7}$/, PL: /^(\+?48)?[4-8]\d{8}$/, CZ: /^(\+?420)?[67]\d{8}$/, TR: /^(\+?905|05)/, AE: /^(\+?9715|05)/, JP: /^(\+?81[789]0|0[789]0)/, KR: /^(\+?8210|010)/, TH: /^(\+?66[689]|0[689])/, MY: /^(\+?601|01)/, ID: /^(\+?628|08)/, IN: /^(\+?91)?[6-9]\d{9}$/, PH: /^(\+?639|09)/, VN: /^(\+?84[35789]|0[35789])/, CN: /^(\+?86)?1\d{10}$/, TW: /^(\+?8869|09)/, SG: /^(\+?65)?[89]\d{7}$/, HK: /^(\+?852)?[569]\d{7}$/ };

/** A mobile number is more likely to be a person's than a club's, so it's left out. */
export function phone(p, country) {
  const d = (p ?? "").replace(/[^\d+]/g, "");
  if (d.replace(/\D/g, "").length < 8 || d.length > 16) return null;
  return MOBILE[country]?.test(d) ? null : d;
}

/** British and Irish numbers start with 0 or the country code. Website builders leave made-up ones behind. */
const LOCAL = { GB: /^(\+44|0044|44|0)[1-9]\d{8,9}$/, IE: /^(\+353|00353|353|0)[1-9]\d{6,8}$/ };
/** Whether a number on a club's own page is plausibly the club's: right for its country, and not somebody's mobile. */
export function clubPhone(p, country) {
  const d = phone(String(p).replace(/\(0\)/g, ""), country);
  return !!d && (!(country in LOCAL) || LOCAL[country].test(d) || (country === "IE" && LOCAL.GB.test(d)));
}
