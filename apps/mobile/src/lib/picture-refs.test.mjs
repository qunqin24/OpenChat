import assert from 'node:assert/strict'
import { beforeEach, describe, it } from 'node:test'

import { MAX_PICTURE_REFS, pictureRefsOf, usePictureRefs } from './picture-refs.ts'

const picture = (n) => ({ id: `f${n}`, handle: `img_0000000${n}`, mediaType: 'image/png', width: 1, height: 1 })
const handles = (id) => pictureRefsOf(usePictureRefs.getState(), id).map((p) => p.handle.at(-1))

describe('usePictureRefs', () => {
  beforeEach(() => usePictureRefs.getState().clear())

  it('keeps each conversation its own, once each, the newest four', () => {
    const { add } = usePictureRefs.getState()
    for (const n of [1, 2, 2, 3, 4, 5]) add('a', picture(n))
    add('b', picture(1))
    assert.equal(handles('a').length, MAX_PICTURE_REFS)
    assert.deepEqual(handles('a'), ['2', '3', '4', '5'])
    assert.deepEqual(handles('b'), ['1'])
    assert.equal(pictureRefsOf(usePictureRefs.getState(), undefined), pictureRefsOf(usePictureRefs.getState(), 'c'))
  })

  it('removes, takes and restores', () => {
    const { add, remove, take, restore } = usePictureRefs.getState()
    add('a', picture(1))
    add('a', picture(2))
    remove('a', picture(1).handle)
    const taken = take('a')
    assert.deepEqual(handles('a'), [])
    add('a', picture(3))
    restore('a', taken)
    assert.deepEqual(handles('a'), ['2', '3'])
  })
})
