import { z } from "zod"

// Mirrors the backend's owner login limits (e-mail up to 254 characters, password up to 100). The backend validates again and is the authority: a password rule
// is never enforced here, because a sign-in form must not reveal or imply the password policy.
export const loginSchema = z.object({
  email: z.string().trim().min(1, "Enter your email address.").max(254, "Email address is too long.").pipe(z.email("Enter a valid email address.")),
  password: z.string().min(1, "Enter your password.").max(100, "Password is too long."),
})

export type LoginValues = z.infer<typeof loginSchema>

// ---------------------------------------------------------------------------------------------------------------------------------------------------------
// Changing the owner password (POST /api/platform/auth/change-password).
//
// The new-password rules are the backend's own (timetable-backend platform-auth.schema.ts `ownerPasswordSchema`): 12 to 100 characters with an uppercase letter, a
// lowercase letter and a digit, and different from the current password. They are checked here only to save the owner a round trip: the backend allows just 5 change
// requests per owner per 15 minutes and counts every one, including a refused one, so a request that cannot succeed should never be sent. The backend validates again
// and is the authority (including whether the CURRENT password is correct, which only it can know).
// ---------------------------------------------------------------------------------------------------------------------------------------------------------

export const OWNER_PASSWORD_MIN = 12
export const OWNER_PASSWORD_MAX = 100

/** The backend's messages for the same rules, so a client-side refusal and a server-side one read alike. */
export const ownerNewPasswordSchema = z
  .string()
  .min(OWNER_PASSWORD_MIN, `Password must be at least ${OWNER_PASSWORD_MIN} characters`)
  .max(OWNER_PASSWORD_MAX, `Password must not exceed ${OWNER_PASSWORD_MAX} characters`)
  .regex(/[A-Z]/, "Password must contain at least one uppercase letter")
  .regex(/[a-z]/, "Password must contain at least one lowercase letter")
  .regex(/[0-9]/, "Password must contain at least one number")

export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, "Enter your current password.").max(OWNER_PASSWORD_MAX, "Current password is too long."),
    newPassword: ownerNewPasswordSchema,
    confirmPassword: z.string().min(1, "Confirm your new password."),
  })
  .superRefine((values, context) => {
    if (values.confirmPassword !== "" && values.newPassword !== values.confirmPassword) {
      context.addIssue({ code: "custom", path: ["confirmPassword"], message: "The passwords do not match." })
    }
    if (values.newPassword !== "" && values.newPassword === values.currentPassword) {
      context.addIssue({ code: "custom", path: ["newPassword"], message: "New password must be different from the current password" })
    }
  })

export type ChangePasswordValues = z.infer<typeof changePasswordSchema>
