import { z } from "zod";

export const workPreferences = {
  any: "Any work arrangement",
  remote: "Remote",
  hybrid: "Hybrid",
  onsite: "On-site",
} as const;

export const availabilityOptions = {
  unspecified: "Prefer not to say",
  available: "Available now",
  exploring: "Open to future opportunities",
} as const;

export const discoveryPreferencesSchema = z.object({
  discoverable: z.boolean(),
  targetRoles: z.string().trim().max(240),
  workPreference: z.enum(["any", "remote", "hybrid", "onsite"]),
  availability: z.enum(["unspecified", "available", "exploring"]),
}).strict();

export type DiscoveryPreferences = z.infer<typeof discoveryPreferencesSchema>;
export type RecruiterPreferences = Omit<DiscoveryPreferences, "discoverable">;
