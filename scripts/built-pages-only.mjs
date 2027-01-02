/**
 * The desktop tests start the built pages. `npm run dev` gives its children the address of its
 * server, and an application of the tests that inherits it does not start (`e2eNetwork.ts`).
 */
import { env } from 'node:process'

delete env.ELECTRON_RENDERER_URL
