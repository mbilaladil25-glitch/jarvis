/* JARVIS reminder alerts.
 * Plain script shared by index.html and helix.html. It polls the server every
 * 20 seconds and announces due reminders with a browser notification and a
 * toast.
 */
(function () {
  'use strict';
  var POLL_MS = 20000;
  var toastEl = null;
  var toastTimer = null;
  var polling = false;
  var notified = {};

  function toast(text, ms) {
    if (!toastEl) {
      toastEl = document.createElement('div');
      toastEl.className = 'reminder-toast';
      toastEl.setAttribute('role', 'status');
      document.body.appendChild(toastEl);
    }
    toastEl.textContent = text;
    toastEl.style.display = 'block';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      if (toastEl) toastEl.style.display = 'none';
    }, ms || 6000);
  }

  function notifyReminder(item) {
    var text = String((item && item.text) || '').trim();
    if (!text) return;
    var id = String((item && item.id) || '');
    if (id && notified[id] && Date.now() - notified[id] < 120000) return;
    if (id) notified[id] = Date.now();
    try {
      if ('Notification' in window && Notification.permission === 'granted') {
        var note = new Notification('JARVIS reminder', { body: text, icon: './icon.svg', tag: 'jarvis-reminder-' + id });
        note.onclick = function () {
          try { window.focus(); note.close(); } catch (e) { /* ignore */ }
        };
      }
    } catch (e) { /* ignore */ }
    toast('Reminder: ' + text, 12000);
    if (id) {
      fetch('./api/reminders/done', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: id }),
      }).catch(function () {});
    }
  }

  function pollReminders() {
    if (polling) return;
    polling = true;
    fetch('./api/reminders/due', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    })
      .then(function (res) { return res.ok ? res.json() : null; })
      .then(function (data) {
        if (!data || !data.ok || !Array.isArray(data.items)) return;
        data.items.forEach(notifyReminder);
      })
      .catch(function () { /* offline or hosted */ })
      .then(function () { polling = false; }, function () { polling = false; });
  }

  function init() {
    setTimeout(pollReminders, 3000);
    setInterval(pollReminders, POLL_MS);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
