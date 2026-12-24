// Close an open menu after a choice, a click outside it, or Escape.
const menus = [...document.querySelectorAll('.menu')]
const shut = (except) => menus.forEach((m) => { if (m !== except) m.open = false })
document.addEventListener('click', (e) => shut(e.target.closest('.menu-panel a') ? null : e.target.closest('.menu')))
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return
  const open = menus.find((m) => m.open)
  if (open) { open.open = false; open.querySelector('summary').focus() }
})

// The contact form and the demo request. The server answers with the field that is wrong.
const form = document.querySelector('form[data-contact]')
if (form) {
  form.noValidate = true // the messages below take the place of the browser's own
  const note = form.querySelector('[role="alert"]')
  const say = (text) => { note.textContent = text; note.hidden = !text }
  form.addEventListener('submit', async (e) => {
    e.preventDefault()
    const wrong = [...form.elements].find((f) => f.willValidate && !f.checkValidity())
    form.querySelectorAll('[aria-invalid]').forEach((f) => f.removeAttribute('aria-invalid'))
    if (wrong) {
      wrong.setAttribute('aria-invalid', 'true')
      wrong.focus()
      const name = wrong.dataset.name
      return say(wrong.validity.valueMissing ? `${name} is required.` : `Enter a valid ${name.toLowerCase()}.`)
    }
    say('')
    const button = form.querySelector('button')
    button.disabled = true
    try {
      const data = new FormData(form)
      const given = { ...Object.fromEntries(data), days: data.getAll('days'), times: data.getAll('times'), consent: data.has('consent') }
      const answer = await fetch('/send', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(given) })
      if (answer.ok) {
        const done = document.getElementById('sent')
        form.hidden = true; done.hidden = false; done.focus()
        return
      }
      const problem = await answer.json().catch(() => null)
      const field = answer.status === 400 && form.elements[problem?.field]
      if (field) {
        field.setAttribute('aria-invalid', 'true')
        field.focus()
        return say(problem.message)
      }
      say(answer.status === 429 ? 'You have sent several messages. Please try again later.' : `Your message could not be sent. Please try again in a few minutes${form.dataset.email ? `, or email ${form.dataset.email}` : ''}.`)
    } catch {
      say('Your message could not be sent. Check your internet connection and try again.')
    } finally {
      button.disabled = false
    }
  })
}
