/**
 * The first import of a check that cannot run unseen: it opens native menus and system messages,
 * takes pictures of the screen, needs the real keyboard focus or keychain, or starts a packaged
 * application. It runs only at a time that the user has agreed to, or on a build server. The other tests
 * are quiet, see `quiet-tests.mjs`.
 */
import { env, exit, stderr } from 'node:process'
import { mayShowWindows } from './test-windows.mjs'

if (!mayShowWindows(env)) {
  stderr.write(
    '没有运行：这项检查会显示窗口或占用键盘焦点，只能在用户同意的时间运行。\n' +
      '得到同意后，在命令前加上 THERSS_TEST_WINDOWS=visible。\n'
  )
  exit(3)
}
