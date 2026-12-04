// The password screen of the public site (see lock.js). Shown before anything else when the question
// bank is encrypted and this browser does not remember the key yet.
import { deriveKey, forgetKey, openBox, rememberedKey, rememberKey, WrongPassword } from '../lock.js';
import { button, clear, h } from '../ui.js';

/**
 * Unlock the encrypted question bank: with the key remembered in this browser, or by asking for the
 * password in `root`. Resolves with the files once the password is right.
 * @param box      the parsed data/locked.json
 * @param storage  localStorage-like, for the remembered key (may be null: then nothing is remembered)
 */
export async function unlock(root, box, storage) {
  const known = await rememberedKey(storage, box);
  if (known) {
    try {
      return await openBox(box, known);
    } catch (e) {
      if (!(e instanceof WrongPassword)) throw e;
      forgetKey(storage); // the password was changed: ask for the new one
    }
  }
  return new Promise((resolve, reject) => {
    const input = h('input', { class: 'text-input', type: 'password', name: 'password', autocomplete: 'current-password',
                               spellcheck: 'false', required: true });
    const remember = h('input', { type: 'checkbox', name: 'remember', checked: Boolean(storage) });
    const message = h('p', { class: 'error', role: 'alert' });
    const submit = button('Unlock', null, { kind: 'primary', type: 'submit' });
    const onSubmit = async (e) => {
      e.preventDefault();
      submit.disabled = true;
      submit.textContent = 'Unlocking…';
      message.textContent = '';
      try {
        const key = await deriveKey(input.value, box);
        const files = await openBox(box, key);
        if (remember.checked) await rememberKey(storage, box, key);
        resolve(files);
      } catch (err) {
        submit.disabled = false;
        submit.textContent = 'Unlock';
        if (!(err instanceof WrongPassword)) { reject(err); return; }
        message.textContent = 'That password is not right. Try again.';
        input.select();
      }
    };
    clear(root).append(h('div', { class: 'view' },
      h('section', { class: 'card unlock', 'data-unlock': '' },
        h('h1', { class: 'card-title' }, 'Enter the password'),
        h('p', {}, 'The question bank of this trainer is protected. Ask the person who shared it with you for the password.'),
        h('form', { class: 'form', onSubmit },
          h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Password'), input),
          submit),
        h('label', { class: 'unlock-remember' }, remember, ' Remember on this device'),
        message,
        h('p', { class: 'muted small' }, 'Your practice progress is not affected: it stays in this browser (and in your gist, ' +
          'if you sync). On a shared computer, untick "Remember on this device".'))));
    input.focus();
  });
}
