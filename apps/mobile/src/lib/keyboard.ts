import { KeyboardController, KeyboardEvents } from 'react-native-keyboard-controller'

/** Longer than a keyboard takes to come up, in ms; past it there is none, only keys of its own. */
const NONE_COMING = 1200

/** Runs `then` once the keyboard is all the way up, with its height; 0 when none comes. */
export function whenKeyboardUp(then: (height: number) => void) {
  if (KeyboardController.isVisible()) return then(KeyboardController.state().height)
  const done = (height: number) => {
    clearTimeout(timer)
    shown.remove()
    then(height)
  }
  const shown = KeyboardEvents.addListener('keyboardDidShow', (event) => done(event.height))
  const timer = setTimeout(() => done(0), NONE_COMING)
}
