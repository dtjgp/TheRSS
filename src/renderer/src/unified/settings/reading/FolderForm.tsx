import { useEffect, useId, useState } from 'react'
import type { ReaderSettings } from '../../../../../shared/readerState'
import { parseStrictReaderSettings } from '../../../../../shared/readerWorkspace'
import type { FormDrafts } from '../../app/forms'
import { useObservable, useServices, type UnifiedServices } from '../../app/services'
import { readingSettingsCopy as copy } from '../../copy/reading'
import { Icon } from '../../icons/Icon'
import { SettingStatus } from '../SettingRow'

type Folders = FormDrafts['folders']
const FIELDS = ['dailyDir', 'weeklyDir', 'notesDir'] as const
const ITEM = 'folders'

const pick = ({ dailyDir, weeklyDir, notesDir }: Folders): Folders => ({
  ...{ dailyDir, weeklyDir, notesDir }
})
const isSame = (left: Folders, right: Folders) =>
  FIELDS.every((field) => (left[field] ?? '') === (right[field] ?? ''))
/** Without the spaces at the ends; an empty field stands for the automatic folder. */
const cleaned = (folders: Folders): Folders => ({
  dailyDir: folders.dailyDir?.trim() || null,
  weeklyDir: folders.weeklyDir?.trim() || null,
  notesDir: folders.notesDir?.trim() || null
})

/** Null when the main process would refuse them. */
function checked(settings: ReaderSettings, folders: Folders): Folders | null {
  try {
    return pick(parseStrictReaderSettings({ ...settings, ...folders }))
  } catch {
    return null
  }
}

async function save(services: UnifiedServices, settings: ReaderSettings, draft: Folders) {
  const { forms, readerSettings, settingWrites } = services
  const folders = checked(settings, cleaned(draft))
  if (!folders) {
    const refused = { status: 'refused', text: () => copy.invalidFolder } as const
    await settingWrites.run('reader', {
      ...{ item: ITEM, write: async () => refused, reread: async () => true }
    })
    return
  }
  await readerSettings.save(ITEM, folders)
  const stored = readerSettings.getSnapshot().config?.settings
  const isStored = stored !== undefined && isSame(stored, folders)
  if (isStored && forms.getSnapshot().folders === draft) forms.set('folders', null)
}

/** Three relative paths with one button. What was typed stays until it is saved. */
export function FolderForm({
  settings,
  isPaused
}: {
  readonly settings: ReaderSettings
  readonly isPaused: boolean
}) {
  const services = useServices()
  const { forms, settingWrites } = services
  const draft = useObservable(forms).folders
  const [isOpen, setIsOpen] = useState(draft !== null)
  const id = useId()
  const shown = draft ?? settings
  // The same text can have been stored elsewhere, or the reply of its save was lost.
  const isStored = draft !== null && isSame(draft, settings)
  useEffect(() => {
    if (isStored) forms.set('folders', null)
  }, [forms, isStored])
  const type = (field: (typeof FIELDS)[number], text: string) => {
    const next = { ...pick(shown), [field]: text }
    forms.set('folders', isSame(next, settings) ? null : next)
    if (settingWrites.of('reader').item === ITEM) settingWrites.clear('reader')
  }
  return (
    <div className="tr-setting">
      <h2>
        <button
          type="button"
          className="tr-opener"
          aria-expanded={isOpen}
          aria-controls={isOpen ? id : undefined}
          onClick={() => setIsOpen(!isOpen)}
        >
          <Icon name="chevron_right" />
          <span>{copy.advanced}</span>
        </button>
      </h2>
      {isOpen && (
        <form
          id={id}
          className="tr-folder-form"
          onSubmit={(event) => {
            event.preventDefault()
            if (!isPaused) void save(services, settings, draft ?? pick(settings))
          }}
        >
          <p>{copy.foldersText}</p>
          {FIELDS.map((field) => (
            <label key={field}>
              {copy.folders[field]}
              <input
                type="text"
                className="tr-setting-input"
                autoComplete="off"
                spellCheck={false}
                placeholder={copy.automatic}
                value={shown[field] ?? ''}
                // It keeps the focus while the group is off.
                readOnly={isPaused}
                onChange={(event) => type(field, event.target.value)}
              />
              {draft !== null && (draft[field] ?? '') !== (settings[field] ?? '') && (
                <span className="tr-folder-stored">{copy.stored(settings[field])}</span>
              )}
            </label>
          ))}
          <button
            type="submit"
            className="tr-button tr-button--primary"
            aria-disabled={isPaused || undefined}
          >
            {copy.save}
          </button>
        </form>
      )}
      <SettingStatus group="reader" item={ITEM} showsSaved />
    </div>
  )
}
