// @vitest-environment jsdom

import { act, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { UiEnvironment } from '../../../../shared/unifiedSettings'
import { fakeUnified } from '../app/unified.testSupport'
import { MCP_TOOLS } from '../copy/connections'
import { helpCopy } from '../copy/help'
import { settingsCopy } from '../copy/settings'
import { FakeReader, flush } from '../today/fakeReader.testSupport'
import { renderApp } from '../unifiedApp.testSupport'

const setup = async (mode: UiEnvironment['mode'] = 'normal', isRead = true) => {
  const unified = fakeUnified({ mode })
  if (!isRead) unified.read.auto = null
  const app = renderApp(new FakeReader(), { unified: unified.api })
  act(() => app.command('open-settings'))
  const button = await screen.findByRole('button', { name: settingsCopy.help })
  await act(flush)
  return { ...app, button }
}
const dialog = () => screen.getByRole('dialog', { name: helpCopy.title })

describe('H1: the help', () => {
  it('has the same content from the menu and from the settings', async () => {
    const { command, user, button } = await setup()
    act(() => command('open-help'))
    const fromMenu = dialog().innerHTML
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await user.click(button)
    // Only the number of the title is another one.
    const plain = (html: string) => html.replaceAll(/(?:id|for|labelledby)="[^"]*"/gu, '')
    expect(plain(dialog().innerHTML)).toBe(plain(fromMenu))
  })

  it('closes with Escape and gives the focus back', async () => {
    const { user, button } = await setup()
    await user.click(button)
    expect(dialog()).toContainElement(document.activeElement as HTMLElement)
    await user.keyboard('{Escape}')
    await waitFor(() => expect(button).toHaveFocus())
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('can be scrolled with the keyboard: its text takes the focus after the close button', async () => {
    const { user, button } = await setup()
    await user.click(button)
    await user.tab()
    await user.tab()
    expect(within(dialog()).getByRole('group', { name: helpCopy.title })).toHaveFocus()
    await user.tab()
    expect(within(dialog()).getByRole('button')).toHaveFocus()
  })

  it('has its six parts, every key and every tool', async () => {
    const { user, button } = await setup()
    await user.click(button)
    const inside = within(dialog())
    expect(inside.getAllByRole('heading', { level: 3 }).map((title) => title.textContent)).toEqual([
      ...[helpCopy.shortcuts, helpCopy.pages, helpCopy.analysis],
      ...[helpCopy.data, helpCopy.network, helpCopy.mcp]
    ])
    for (const [key, text] of [...helpCopy.keys, ...helpCopy.pageTexts, ...helpCopy.mcpTools]) {
      const term = inside.getAllByRole('term').find(({ textContent }) => textContent === key)
      expect(term?.nextElementSibling).toHaveTextContent(text)
    }
    expect(inside.queryByRole('link')).toBeNull()
  })

  it('agrees with the page of the connections and with what the sources page does', () => {
    expect(helpCopy.mcpTools.map(([name]) => name)).toEqual([...MCP_TOOLS])
    // An opened row reads only what is stored, so only the refresh is named.
    expect(helpCopy.networkTexts.filter((text) => text.includes('一个信息源'))).toEqual([
      '刷新一个信息源的内容。'
    ])
  })

  it.each(['normal', 'trial', 'test-package'] as const)('names the data of: %s', async (mode) => {
    const { user, button } = await setup(mode)
    await user.click(button)
    for (const [name, text] of Object.entries(helpCopy.dataPlaces))
      expect(within(dialog()).queryAllByText(text)).toHaveLength(name === mode ? 1 : 0)
  })

  it('names no folder while the place is not known', async () => {
    const { user, button } = await setup('trial', false)
    await user.click(button)
    expect(within(dialog()).getByText(helpCopy.dataUnknown)).toBeVisible()
  })
})
