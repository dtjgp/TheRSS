import { localDateKey } from '../../../../../shared/date'
import { clockTime } from '../clock'
import { grouped, plural, type Words } from '../language'
import type * as zh from '../zh/analysisSettings'
import { formatEnFullDate } from './dates'

/** The texts of the analysis page of the settings. */

const NOT_IN_TRIAL = 'Not available in the trial'

export const interestsCopy = {
  name: 'Research background',
  text: 'Used to plan searches. It is not used to analyze papers, and it does not change earlier results.',
  count: (length: number, max: number) => `${grouped(length)} / ${grouped(max)} characters`,
  long: (max: number) =>
    `Use at most ${plural(max, '1 character', `${grouped(max)} characters`)}. Shorten the text, then save.`,
  characters: 'The text has control characters that can’t be saved. Delete them, then save.',
  save: 'Save research background',
  stored: 'Research background that is saved now',
  nothingStored: 'Empty',
  loading: 'Loading the research background',
  unreadable: 'Can’t load the research background.',
  retry: 'Reload'
} satisfies Words<typeof zh.interestsCopy>

export const defaultRunnerCopy = {
  name: 'Default analysis method',
  text: 'Used for searches and analyses. You can choose another one there each time. It calls an external model, which may cost money.',
  auto: 'Automatic',
  autoText:
    'Automatic: uses the method of the last search, or the first available one if there is none.',
  available: (name: string) => `${name} (available)`,
  unavailable: (name: string) => `${name} (not available)`,
  checking: 'Checking which methods are available',
  unchecked: 'Can’t check which methods are available.',
  retry: 'Check again',
  notNow: (name: string) => `${name} is not available now`
} satisfies Words<typeof zh.defaultRunnerCopy>

const LENGTH_TEXT = 'The key needs 1 to 20,000 characters.'
const KEY_REQUIRED =
  'After a change of the API type or the address, enter a new key or clear the saved key first.'

export const providerCopy = {
  name: 'Model service',
  text: 'Analyses and search plans are sent to this service.',
  loading: 'Loading the model service',
  unreadable: 'Can’t load the settings of the model service.',
  retry: 'Reload',
  fields: {
    name: 'Name',
    protocol: 'API type',
    baseUrl: 'Address',
    model: 'Model',
    apiKey: 'Key'
  },
  protocols: {
    'openai-compatible': 'OpenAI compatible',
    'anthropic-compatible': 'Anthropic compatible'
  },
  addressText: 'Starts with https. A service on this Mac can use http.',
  hasKey: 'Saved',
  noKey: 'Not set',
  keyText: 'Leave it empty to keep the saved key.',
  keyRequired: KEY_REQUIRED,
  keyNotSaved: 'The key that you entered was not saved. Enter it again.',
  containsKey:
    'This field had the key in it and was cleared. Fill it in again, and enter the key again.',
  invalid: {
    name: 'Enter a name of at most 80 characters.',
    baseUrl:
      'Check the address. It must start with https (or http for a service on this Mac) and have no user name, password, question mark or number sign.',
    model: 'Enter a model of at most 200 characters.',
    apiKey: LENGTH_TEXT
  },
  addressAgain: 'Enter the address again',
  refused: {
    invalid: 'Not saved. Check the fields that have a message.',
    'contains-key': 'Not saved. Check the fields that have a message.',
    'key-required': `Not saved. ${KEY_REQUIRED}`,
    'no-encryption': 'Not saved. This Mac can’t encrypt the key now.',
    trial: NOT_IN_TRIAL
  },
  save: 'Save',
  needsFields: 'Enter a name, an address and a model.',
  notInTrial: NOT_IN_TRIAL,

  uncertain:
    'Can’t confirm that the key was replaced. Enter it again and save, or keep the current settings.',
  keepCurrent: 'Keep current settings',
  stored: 'Settings that are saved now',
  nothingStored: 'No model service is saved.',

  test: 'Test connection',
  testing: 'Testing the connection',
  testText: 'Sends one very small request to this address, which may cost money.',
  testOff: {
    trial: NOT_IN_TRIAL,
    nothing: 'Save the model service before you test it',
    address: 'Enter the address again',
    uncertain: 'Settle the key before you test',
    changed: 'Save before you test'
  },
  results: {
    connected: 'Connected',
    authentication_failed: 'The key was rejected',
    dns_failed: 'The address was not found',
    model_not_found: 'The model was not found',
    timeout: 'Timed out',
    protocol_error: 'The reply has the wrong format',
    network_error: 'Network error'
  },
  testedAt: (time: string) => {
    const date = new Date(time)
    return `Tested on ${formatEnFullDate(localDateKey(date))}, ${clockTime(date)}`
  },
  testFailed: 'The test gave no result. Try again.',
  noProvider: 'There is nothing to test. Save a model service first.',

  clear: 'Clear key',
  clearQuestion: 'Clear the saved key?',
  clearText:
    'You can’t undo this. A service that needs a key can’t be used until you enter one again.',
  cancel: 'Cancel',
  clearNow: 'Clear',
  cleared: 'Key cleared',
  notCleared: 'Not cleared. Try again.'
} satisfies Words<typeof zh.providerCopy>
