import type { TextRegion } from "../TextRecognizer";

export const STUDY_REGION_ORDERS = [
    { label: "Longest text first", data: "longest" },
    { label: "Subtitles first", data: "subtitles" },
] as const;

export type StudyRegionOrder = typeof STUDY_REGION_ORDERS[number]["data"];
export const DEFAULT_STUDY_REGION_ORDER: StudyRegionOrder = "longest";

export function parseStudyRegionOrder(value: unknown): StudyRegionOrder {
    return value === "subtitles" ? value : DEFAULT_STUDY_REGION_ORDER;
}

export function sortStudyRegions(regions: readonly TextRegion[]): TextRegion[] {
    return regions
        .map(region => ({ region, length: region.text.trim().replace(/\s+/g, " ").length }))
        .sort((a, b) => b.length - a.length)
        .map(({ region }) => region);
}
