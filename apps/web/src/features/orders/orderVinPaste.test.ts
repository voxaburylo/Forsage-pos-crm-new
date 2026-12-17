import { describe, expect, it } from 'vitest'
import { vinPhotoFromPaste, type PasteItem } from './orderVinPaste'

const photo = new File(['x'], 'screen.png', { type: 'image/png' })
const image: PasteItem = { kind: 'file', type: 'image/png', getAsFile: () => photo }
const text: PasteItem = { kind: 'string', type: 'text/plain', getAsFile: () => null }

describe('vinPhotoFromPaste', () => {
  it('takes a pasted screenshot outside fields', () => {
    expect(vinPhotoFromPaste([image], '', false)).toBe(photo)
  })
  it('takes a pasted screenshot while the cursor is in the search field (the owner’s case)', () => {
    expect(vinPhotoFromPaste([image], '', true)).toBe(photo)
  })
  it('leaves text pastes in a field alone', () => {
    expect(vinPhotoFromPaste([text, image], 'WVWZZZ1KZ8W000123', true)).toBeNull()
  })
  it('ignores pastes without a picture', () => {
    expect(vinPhotoFromPaste([text], 'abc', false)).toBeNull()
    expect(vinPhotoFromPaste(undefined, '', false)).toBeNull()
  })
})
