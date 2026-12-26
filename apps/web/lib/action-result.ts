/** The result of a Server Action that returns no data. */
export type ActionResult = { success: true } | { success: false; error: string }
