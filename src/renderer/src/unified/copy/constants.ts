/** Names that are the same in every language. They are not texts, so no language file has them. */

/** The variable has the priority over every folder that is chosen in the application. */
export const FOLDER_VARIABLE = 'THERSS_LLM_WIKI_PATH'

/** As `src/mcp/server.ts` registers them. */
export const MCP_TOOLS = ['list_today_items', 'get_item', 'get_analysis_context'] as const
