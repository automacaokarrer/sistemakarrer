import { processTypeDetailsJson, parseProcessTypeDetails } from "./process-type";

export const serviceAreaValues = ["financial", "civil", "labor", "family", "criminal", "social_security", "consumer", "tax", "administrative", "other"] as const;
export type ServiceAreaValue = typeof serviceAreaValues[number];

export function serviceAreaValue(value: unknown): ServiceAreaValue | null {
  return typeof value === "string" && (serviceAreaValues as readonly string[]).includes(value) ? value as ServiceAreaValue : null;
}

export const serviceAreaDetailsJson = processTypeDetailsJson;
export const parseServiceAreaDetails = parseProcessTypeDetails;
