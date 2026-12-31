import assert from 'node:assert/strict'
import { test } from 'node:test'

import { matchesSetting } from './settings-search.ts'

test('an empty search leaves every row', () => {
  assert.equal(matchesSetting('  ', 'Theme', ''), true)
})

test('a row is found by its name or a keyword, ignoring case', () => {
  assert.equal(matchesSetting('THE', 'Theme', ''), true)
  assert.equal(matchesSetting('dark', 'Theme', 'appearance, Dark,light'), true)
  assert.equal(matchesSetting('深色', '主题', '外观,深色'), true)
})

test('a row without the words is left out', () => {
  assert.equal(matchesSetting('memory', 'Theme', 'appearance,dark'), false)
  // Not across two keywords.
  assert.equal(matchesSetting('ance,da', 'Theme', 'appearance,dark'), false)
})
