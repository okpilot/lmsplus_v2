/** The result of a Server Action that returns no data. */
export type ActionResult = { success: true } | { success: false; error: string }

/** The result of a save whose time the screen shows. `savedAt` is the time of the server in ms. */
export type TimedSaveResult = { success: true; savedAt: number } | { success: false; error: string }
