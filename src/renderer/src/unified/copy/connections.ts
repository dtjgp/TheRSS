import * as en from './en/connections'
import { live } from './language'
import * as zh from './zh/connections'

export { MCP_TOOLS } from './constants'

export const { connectionsCopy, checkText } = live(zh, en)
