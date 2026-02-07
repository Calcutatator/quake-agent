import { z } from "zod";
import { createAgentApp } from "@lucid-agents/hono";
import { createAgent } from "@lucid-agents/core";
import { http } from "@lucid-agents/http";
import { payments, paymentsFromEnv } from "@lucid-agents/payments";

const agent = await createAgent({
  name: "quake-agent",
  version: "1.0.0",
  description: "Real-time earthquake data from USGS. Track seismic activity worldwide.",
})
  .use(http())
  .use(payments({ config: paymentsFromEnv() }))
  .build();

const { app, addEntrypoint } = await createAgentApp(agent);

const USGS_BASE = "https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary";

function formatQuake(feature: any) {
  return {
    id: feature.id,
    magnitude: feature.properties.mag,
    place: feature.properties.place,
    time: new Date(feature.properties.time).toISOString(),
    tsunami: feature.properties.tsunami === 1,
    url: feature.properties.url,
    coordinates: {
      latitude: feature.geometry.coordinates[1],
      longitude: feature.geometry.coordinates[0],
      depth: feature.geometry.coordinates[2],
    },
  };
}

// 1. FREE: Overview - current seismic summary
addEntrypoint({
  key: "overview",
  description: "Free overview of significant earthquakes this week",
  input: z.object({}),
  price: "0",
  handler: async () => {
    const res = await fetch(`${USGS_BASE}/significant_week.geojson`);
    const data = await res.json();
    return {
      output: {
        status: "succeeded",
        count: data.metadata.count,
        title: data.metadata.title,
        earthquakes: data.features.slice(0, 5).map(formatQuake),
      },
    };
  },
});

// 2. PAID: Lookup - earthquakes by magnitude threshold for a region
addEntrypoint({
  key: "lookup",
  description: "Look up recent earthquakes by minimum magnitude",
  input: z.object({
    minMagnitude: z.enum(["2.5", "4.5"]).default("4.5"),
  }),
  price: "0.001",
  handler: async (ctx) => {
    const input = ctx.input as { minMagnitude: string };
    const res = await fetch(`${USGS_BASE}/${input.minMagnitude}_day.geojson`);
    const data = await res.json();
    return {
      output: {
        status: "succeeded",
        count: data.metadata.count,
        minMagnitude: input.minMagnitude,
        period: "past 24 hours",
        earthquakes: data.features.map(formatQuake),
      },
    };
  },
});

// 3. PAID: Recent - all earthquakes past hour
addEntrypoint({
  key: "recent",
  description: "All earthquakes detected in the past hour",
  input: z.object({}),
  price: "0.002",
  handler: async () => {
    const res = await fetch(`${USGS_BASE}/all_hour.geojson`);
    const data = await res.json();
    return {
      output: {
        status: "succeeded",
        count: data.metadata.count,
        period: "past hour",
        earthquakes: data.features.map(formatQuake),
      },
    };
  },
});

// 4. PAID: Significant - significant earthquakes past month
addEntrypoint({
  key: "significant",
  description: "Significant earthquakes from the past month",
  input: z.object({}),
  price: "0.002",
  handler: async () => {
    const res = await fetch(`${USGS_BASE}/significant_month.geojson`);
    const data = await res.json();
    return {
      output: {
        status: "succeeded",
        count: data.metadata.count,
        period: "past 30 days",
        earthquakes: data.features.map(formatQuake),
      },
    };
  },
});

// 5. PAID: Hourly - 4.5+ magnitude past day with stats
addEntrypoint({
  key: "major",
  description: "Major earthquakes (4.5+) in the past 24 hours with statistics",
  input: z.object({}),
  price: "0.003",
  handler: async () => {
    const res = await fetch(`${USGS_BASE}/4.5_day.geojson`);
    const data = await res.json();
    const quakes = data.features.map(formatQuake);
    const magnitudes = quakes.map((q: any) => q.magnitude);
    return {
      output: {
        status: "succeeded",
        count: quakes.length,
        period: "past 24 hours",
        stats: {
          maxMagnitude: magnitudes.length ? Math.max(...magnitudes) : null,
          avgMagnitude: magnitudes.length
            ? +(magnitudes.reduce((a: number, b: number) => a + b, 0) / magnitudes.length).toFixed(2)
            : null,
        },
        earthquakes: quakes,
      },
    };
  },
});

// 6. PAID: Report - comprehensive weekly seismic analysis
addEntrypoint({
  key: "report",
  description: "Comprehensive weekly seismic report with analysis",
  input: z.object({}),
  price: "0.005",
  handler: async () => {
    const [sigRes, allRes] = await Promise.all([
      fetch(`${USGS_BASE}/significant_week.geojson`),
      fetch(`${USGS_BASE}/4.5_week.geojson`),
    ]);
    const sigData = await sigRes.json();
    const allData = await allRes.json();

    const allQuakes = allData.features.map(formatQuake);
    const magnitudes = allQuakes.map((q: any) => q.magnitude);

    const regionCounts: Record<string, number> = {};
    for (const q of allQuakes) {
      const region = (q as any).place?.split(", ").pop() || "Unknown";
      regionCounts[region] = (regionCounts[region] || 0) + 1;
    }

    const topRegions = Object.entries(regionCounts)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([region, count]) => ({ region, count }));

    return {
      output: {
        status: "succeeded",
        period: "past 7 days",
        summary: {
          significantCount: sigData.metadata.count,
          totalMajor: allData.metadata.count,
          maxMagnitude: magnitudes.length ? Math.max(...magnitudes) : null,
          avgMagnitude: magnitudes.length
            ? +(magnitudes.reduce((a: number, b: number) => a + b, 0) / magnitudes.length).toFixed(2)
            : null,
        },
        topRegions,
        significantQuakes: sigData.features.map(formatQuake),
        recentMajor: allQuakes.slice(0, 10),
      },
    };
  },
});

export { app };
