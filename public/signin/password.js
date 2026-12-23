// Adds the show / hide button to the password box.
;(() => {
  const input = document.querySelector('input[name=password]')
  const OPEN =
    '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/>'
  const btn = document.createElement('button')
  btn.type = 'button'
  btn.className = 'eye'
  const show = on => {
    input.type = on ? 'text' : 'password'
    btn.innerHTML = `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${OPEN}${on ? '' : '<path d="M4 4l16 16"/>'}</svg>`
    btn.setAttribute('aria-label', on ? 'Hide password' : 'Show password')
    btn.title = on ? 'Hide password' : 'Show password'
  }
  btn.onclick = () => {
    const at = input.selectionStart
    show(input.type === 'password')
    input.focus()
    input.setSelectionRange(at, at)
  }
  input.form.addEventListener('submit', () => show(false)) // so the browser saves it as a password
  const box = document.createElement('span')
  box.className = 'pw'
  input.replaceWith(box)
  box.append(input, btn)
  show(false)
  if (input.autofocus) input.focus()
})()
