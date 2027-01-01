import { expect, it } from 'vitest'
import { flush } from '../today/fakeMethod.testSupport'
import { adopts, OTHER, PAPER, REPO, setupLibrary } from './library.testSupport'
import { readerPapers } from './readerPapers'

it('gives the known papers with the names of their projects, and nothing else', async () => {
  const { library, store } = setupLibrary()
  const { id, name } = library.putProject('KV Cache')
  library.put(PAPER, { marks: { saved: true }, projectIds: [id, 'gone'] })
  library.put(OTHER, { marks: { read: true } })
  library.put(REPO, { marks: { saved: true } })
  library.putNotes(PAPER, ['A note'])
  store.request([PAPER, OTHER, REPO])
  await flush()
  const paper = { arxivId: PAPER.slice(6), bookmarked: true, read: false, notes: [] }
  const other = { arxivId: OTHER.slice(6), bookmarked: false, read: true, projects: [], notes: [] }
  store.start()
  await adopts(store, `work:${PAPER}`, library.recordReply(PAPER))
  await flush()
  expect(readerPapers(store.getSnapshot())).toEqual([
    { ...paper, projects: [name], notes: ['A note'] },
    other
  ])
  library.fail()
  store.focused()
  await flush()
  expect(readerPapers(store.getSnapshot())).toEqual([])
})
