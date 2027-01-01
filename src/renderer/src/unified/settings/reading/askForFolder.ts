import type { LlmWikiFolderChoice } from '../../../../../shared/llmWikiSettings'
import type { SettingGroup, SettingWrites } from '../../app/settingWrites'

const open = new WeakSet<SettingWrites>()

/** The path from the folder dialog of the system; null when there is nothing to save. */
export async function askForFolder(
  settingWrites: SettingWrites,
  group: SettingGroup,
  item: string,
  ask: () => Promise<LlmWikiFolderChoice>
): Promise<string | null> {
  if (open.has(settingWrites)) return null
  open.add(settingWrites)
  try {
    const { canceled, path } = await ask()
    return canceled ? null : path
  } catch {
    // No dialog was shown, so it is certain that nothing was stored.
    await settingWrites.run(group, {
      ...{ item, write: async () => ({ status: 'not-saved' }), reread: async () => true }
    })
    return null
  } finally {
    open.delete(settingWrites)
  }
}
