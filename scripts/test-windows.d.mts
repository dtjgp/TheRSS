export type TestEnvironment = Readonly<Record<string, string | undefined>>
/** Only the values that a build server really sets. */
export declare function isBuildServer(env: TestEnvironment): boolean
/** Whether the windows of a test may be seen: on a build server, or when the user has agreed. */
export declare function mayShowWindows(env: TestEnvironment): boolean
/** Why a quiet run cannot start with these variables; null when it can. */
export declare function refusedVariables(env: TestEnvironment, script?: string): string | null
/** The program that a quiet run starts for this one. Throws for an application it cannot hide. */
export declare function quietExecutable(
  file: string,
  known: { readonly electron: string; readonly quiet: string }
): string
