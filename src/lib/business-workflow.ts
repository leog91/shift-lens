import { z } from "zod";

export const rosterWeekdays = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"] as const;

export const BusinessWorkflowSchema = z.object({
  paidHoursFormat: z.enum(["breakdown", "total-only"]),
  rosterCloseTimes: z.partialRecord(z.enum(rosterWeekdays), z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/))
});

export type BusinessWorkflow = z.infer<typeof BusinessWorkflowSchema>;

export const restaurantWorkflow: BusinessWorkflow = {
  paidHoursFormat: "breakdown",
  rosterCloseTimes: {
    monday: "22:00", tuesday: "22:00", wednesday: "22:00", thursday: "22:00",
    friday: "23:00", saturday: "23:00", sunday: "22:00"
  }
};

export const genericWorkflow: BusinessWorkflow = { paidHoursFormat: "total-only", rosterCloseTimes: {} };
