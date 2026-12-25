// The booking site (Stage 4 brick 1, redesigned in Stage 6): the page at /book/<slug> (book.html)
// and a booking's own page at /book/manage/<token>. Dates and rooms on one page, then the guest's
// details; what they picked is kept in the address, so the phone's Back button and a shared link
// work. No sign-in, no app, no service worker; the server prices everything.
import { Offline } from './api'
import { openBooking } from './booking-page'
import { openHome } from './home'
import './book.css'

const [, , first = '', second = ''] = window.location.pathname.split('/')
if (first === 'manage') void openBooking(second)
else void openHome(first)

// Kept so a stray rejection never leaves the page blank without a word in the console.
window.addEventListener('unhandledrejection', (event) => {
  if (event.reason instanceof Offline) event.preventDefault()
})
