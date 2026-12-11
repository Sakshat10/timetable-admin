import { z } from "zod"
import { UUID_PATTERN, accessSchema, isSchoolId, schoolAdminSchema, schoolPath } from "./schools.ts"
import { api, type ApiClientInstance } from "./client.ts"

// The owner API for the administrators of ONE school (Phase 4C), mirroring the backend's platform-school-admin module. The owner sees only the safe columns:
// never a password hash, never a session. There is no last-login, invitation or usage field in the contract and none here.
//
// The temporary password exists only in the `resetPassword` result. This module never stores, logs or caches it; the caller keeps it in component state only.

export const adminSchema = schoolAdminSchema.extend({ schoolId: z.string().regex(UUID_PATTERN) })
export type SchoolAdminRecord = z.infer<typeof adminSchema>

/** What deactivate and reactivate return. `schoolAccess` says whether the SCHOOL still refuses its administrators (a suspension or subscription limit is never overridden). */
export const adminActionSchema = z.object({
  admin: adminSchema,
  schoolAccess: accessSchema,
  // The sessions the backend deleted. Only meaningful for a deactivation; a reactivation always reports 0.
  devicesSignedOut: z.number().int().nonnegative(),
})
export type AdminActionResult = z.infer<typeof adminActionSchema>

/** The ONE response that carries a new temporary password. */
export const adminPasswordResetSchema = z.object({
  schoolId: z.string().regex(UUID_PATTERN),
  adminId: z.string().regex(UUID_PATTERN),
  adminName: z.string().nullable(),
  adminEmail: z.string(),
  isActive: z.boolean(),
  temporaryPassword: z.string().min(1),
  mustChangePassword: z.boolean(),
  devicesSignedOut: z.number().int().nonnegative(),
})
export type AdminPasswordReset = z.infer<typeof adminPasswordResetSchema>

function adminPath(schoolId: string, adminId: string, suffix = ""): string {
  // A programming error, not a runtime condition: never build a path from an unchecked string.
  if (!isSchoolId(adminId)) throw new Error("An administrator id must be a UUID")
  return schoolPath(schoolId, `/admins/${adminId}${suffix}`)
}

export function createSchoolAdminsApi(client: ApiClientInstance = api) {
  return {
    /** GET .../admins, oldest first. */
    async list(schoolId: string, signal?: AbortSignal): Promise<SchoolAdminRecord[]> {
      return (await client.get(schoolPath(schoolId, "/admins"), { schema: z.array(adminSchema), signal })).data
    },

    /** GET .../admins/:adminId. An administrator of another school is a 404, never that school's record. */
    async get(schoolId: string, adminId: string, signal?: AbortSignal): Promise<SchoolAdminRecord> {
      return (await client.get(adminPath(schoolId, adminId), { schema: adminSchema, signal })).data
    },

    /** PATCH .../deactivate. Signs the administrator out everywhere. A repeat is a 409 NO_CHANGE. */
    async deactivate(schoolId: string, adminId: string): Promise<{ message: string; result: AdminActionResult }> {
      const { data, message } = await client.patch(adminPath(schoolId, adminId, "/deactivate"), { schema: adminActionSchema, body: {} })
      return { message, result: data }
    },

    /** PATCH .../reactivate. The administrator needs a fresh sign-in. A repeat is a 409 NO_CHANGE. */
    async reactivate(schoolId: string, adminId: string): Promise<{ message: string; result: AdminActionResult }> {
      const { data, message } = await client.patch(adminPath(schoolId, adminId, "/reactivate"), { schema: adminActionSchema, body: {} })
      return { message, result: data }
    },

    /** POST .../reset-password. Replaces the password, signs the administrator out everywhere, and returns the new temporary password ONCE. Keep it in component state only. */
    async resetPassword(schoolId: string, adminId: string): Promise<AdminPasswordReset> {
      return (await client.post(adminPath(schoolId, adminId, "/reset-password"), { schema: adminPasswordResetSchema, body: {} })).data
    },
  }
}

export const schoolAdminsApi = createSchoolAdminsApi()
