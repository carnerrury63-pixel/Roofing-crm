// Weather: reading NOAA's storm reports, distances, and judging install-day forecasts.
import { describe, expect, it } from "vitest";
import { hailLabel, miles, parseStormCsv, roofRisk, spcDay } from "../../../apps/web/lib/weather-parse.js";

const HAIL = `Time,Size,Location,County,State,Lat,Lon,Comments
2135,175,2 N Franklin,Williamson,TN,35.95,-86.87,Golf ball hail, covered the ground. (OHX)
2140,100,Brentwood,Williamson,TN,36.03,-86.78,
bad,line
2150,UNK,Nowhere,Somewhere,TN,999,-86.7,Bad point`;

describe("storm reports", () => {
  it("reads hail sizes in inches, keeps commas in the comment, skips bad lines", () => {
    const r = parseStormCsv(HAIL, "hail", "2026-12-23");
    expect(r).toHaveLength(2);
    expect(r[0]).toMatchObject({
      size: 1.75,
      place: "2 N Franklin",
      county: "Williamson",
      state: "TN",
      lat: 35.95,
      time: "21:35 UTC",
    });
    expect(r[0]?.note).toBe("Golf ball hail, covered the ground. (OHX)");
    expect(r[1]?.note).toBe("");
  });

  it("reads wind gusts in mph, and unmeasured as no number", () => {
    const r = parseStormCsv(
      "Time,Speed,Location,County,State,Lat,Lon,Comments\n0105,UNK,X,Y,TN,36,-86,Trees down\n0110,65,X,Y,TN,36.1,-86,",
      "wind",
      "2026-12-23",
    );
    expect(r.map((x) => x.size)).toEqual([null, 65]);
  });

  it("names NOAA's day files", () => {
    expect(spcDay("2026-12-23")).toBe("261223");
  });

  it("measures miles", () => {
    expect(miles(36.1627, -86.7816, 35.9251, -86.8689)).toBeCloseTo(17.1, 0);
    expect(miles(36, -86, 36, -86)).toBe(0);
  });

  it("names hail sizes the way roofers say them", () => {
    expect(hailLabel(1.75)).toBe('1.75" (golf ball)');
    expect(hailLabel(1)).toBe('1.00" (quarter)');
    expect(hailLabel(0.5)).toBe('0.50"');
    expect(hailLabel(null)).toBe("Size not given");
  });
});

describe("install-day forecast", () => {
  const day = {
    date: "2026-12-24",
    name: "Thursday",
    high: 55,
    low: 38,
    rain: 10,
    wind: "5 to 10 mph",
    windMph: 10,
    short: "Sunny",
  };
  it("a calm, dry day is fine", () => expect(roofRisk(day)).toBeNull());
  it("flags rain, wind, storms and cold", () => {
    expect(roofRisk({ ...day, rain: 70 })).toBe("70% chance of rain");
    expect(roofRisk({ ...day, windMph: 30, short: "Chance Thunderstorms" })).toBe("wind to 30 mph, storms");
    expect(roofRisk({ ...day, high: 34 })).toBe("high of 34°");
  });
});
