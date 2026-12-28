// Dal telefono: la password sblocca lo schermo di cui si è inquadrato il codice.

import { $, chiedi, logo } from '../comune/comune.js';

const codice = location.search.slice(1);
$('.nome-gioco').append(logo());
$('#password').focus();
$('form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const b = $('form button');
  const errore = $('#errore');
  errore.textContent = '';
  b.disabled = true;
  try {
    const r = await chiedi({ f: 'sblocca', codice, password: $('#password').value });
    if (r.fatto) {
      $('form').hidden = true;
      $('section').hidden = false;
      return;
    }
    errore.textContent = r.errore ?? 'Riprova.';
  } catch {
    errore.textContent = 'Internet non risponde: riprova.';
  }
  b.disabled = false;
});
