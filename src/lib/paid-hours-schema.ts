import { z } from "zod";

export function paidHoursSchema(minutes: z.ZodNumber) {
  return z.union([
    z.object({
      ordinaryPaidMinutes: minutes,
      sundayPaidMinutes: minutes,
      otherPaidMinutes: minutes,
      displayedTotalPaidMinutes: minutes.nullable()
    }),
    z.object({
      ordinaryPaidMinutes: z.null(),
      sundayPaidMinutes: z.null(),
      otherPaidMinutes: z.null(),
      displayedTotalPaidMinutes: minutes
    })
  ]);
}
