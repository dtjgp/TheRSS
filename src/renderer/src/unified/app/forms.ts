import type { ModelProviderInput } from '../../../../shared/models'
import type { ReaderSettings } from '../../../../shared/readerState'
import { Published, type Observable } from './observable'

/** What the user typed and did not save. No form has a place for the key of the model service. */
export interface FormDrafts {
  readonly interests: string
  readonly folders: Readonly<Pick<ReaderSettings, 'dailyDir' | 'weeklyDir' | 'notesDir'>>
  readonly provider: Readonly<Omit<ModelProviderInput, 'apiKey'>>
}

export type FormSnapshot = { readonly [Id in keyof FormDrafts]: FormDrafts[Id] | null }

/** The changed text forms of the settings. They stay while another tab or page is shown. */
export interface Forms extends Observable<FormSnapshot> {
  /** Give null when the text is the same as the saved one. */
  readonly set: <Id extends keyof FormDrafts>(id: Id, draft: FormDrafts[Id] | null) => void
  readonly isChanged: () => boolean
}

export function createForms(): Forms {
  const published = new Published<FormSnapshot>({ interests: null, folders: null, provider: null })
  return {
    subscribe: published.subscribe,
    getSnapshot: published.getSnapshot,
    set: (id, draft) => published.publish({ ...published.getSnapshot(), [id]: draft }),
    isChanged: () => Object.values(published.getSnapshot()).some((draft) => draft !== null)
  }
}
