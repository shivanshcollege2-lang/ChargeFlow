document.addEventListener('DOMContentLoaded', async () => {
  if (!API.token()) return location.assign('/login.html');
  const name = document.getElementById('name');
  const storedUser = localStorage.getItem('cfUser');
  try {
    name.textContent = storedUser ? JSON.parse(storedUser).name || 'Driver' : 'Driver';
  } catch {
    name.textContent = 'Driver';
  }

  const bookingList = document.getElementById('bookingList');
  const notificationList = document.getElementById('notificationList');
  const sessionList = document.getElementById('sessionList');
  const containers = [bookingList, notificationList, sessionList];
  const emptyMessage = message => {
    const empty = document.createElement('div');
    empty.className = 'empty';
    empty.textContent = message;
    return empty;
  };
  const makeAction = (label, className, action, id) => {
    const button = document.createElement('button');
    button.className = `btn ${className}`;
    button.textContent = label;
    button.dataset.action = action;
    button.dataset.recordId = id;
    return button;
  };
  const makeItem = (titleText, detailsText, className = '') => {
    const item = document.createElement('div');
    item.className = `item ${className}`.trim();
    const title = document.createElement('b');
    title.textContent = titleText;
    const details = document.createElement('small');
    details.textContent = detailsText;
    item.append(title, details);
    return item;
  };

  async function load() {
    try {
      const data = await API.request('/api/dashboard');
      document.getElementById('bookings').textContent = data.stats.bookings;
      document.getElementById('energy').textContent = `${Number(data.stats.energyKwh).toFixed(2)} kWh`;
      document.getElementById('unread').textContent = data.stats.unread;

      const bookingItems = data.bookings.slice().reverse().map(booking => {
        const item = makeItem(
          booking.stationName,
          `${booking.date} · ${booking.time} · ${booking.duration} min · ${booking.status}`
        );
        if (booking.status === 'confirmed') {
          const actions = document.createElement('div');
          actions.className = 'item-actions';
          actions.append(
            makeAction('Cancel', 'btn-secondary', 'cancel-booking', booking.id),
            makeAction('Start charging', 'btn-primary', 'start-session', booking.id)
          );
          item.append(actions);
        }
        return item;
      });
      bookingList.replaceChildren(...(bookingItems.length ? bookingItems : [emptyMessage('No bookings yet.')]));

      const notificationItems = data.notifications.slice(0, 8).map(notification => {
        const item = makeItem(notification.title, notification.text, notification.read ? '' : 'unread');
        if (!notification.read) {
          const actions = document.createElement('div');
          actions.className = 'item-actions';
          actions.append(makeAction('Mark read', 'btn-secondary', 'read-notification', notification.id));
          item.append(actions);
        }
        return item;
      });
      notificationList.replaceChildren(...(notificationItems.length ? notificationItems : [emptyMessage('No notifications.')]));

      const sessionItems = data.sessions.slice().reverse().map(session => {
        const item = makeItem(
          session.stationName,
          `${session.id} · ${session.status} · ${Number(session.energyKwh || 0)} kWh · ₹${Number(session.cost || 0)}`
        );
        if (session.status === 'active') {
          const actions = document.createElement('div');
          actions.className = 'item-actions';
          actions.append(makeAction('Complete session', 'danger', 'complete-session', session.id));
          item.append(actions);
        }
        return item;
      });
      sessionList.replaceChildren(...(sessionItems.length ? sessionItems : [emptyMessage('No charging sessions yet.')]));
    } catch (error) {
      if (error.message.includes('Login') || error.message.includes('Session')) {
        API.clearSession();
        location.assign('/login.html');
        return;
      }
      containers.forEach(container => container.replaceChildren(emptyMessage('Unable to load this information. Please try again.')));
    }
  }

  document.getElementById('logout').addEventListener('click', async () => {
    try {
      await API.request('/api/auth/logout', { method: 'POST' });
    } catch {
      window.alert('Logout could not be confirmed. Your session will still expire automatically.');
    }
    API.clearSession();
    location.assign('/');
  });

  document.addEventListener('click', async event => {
    const button = event.target.closest('button[data-action]');
    if (!button) return;
    button.disabled = true;
    const { action, recordId } = button.dataset;
    try {
      if (action === 'cancel-booking') {
        await API.request(`/api/bookings/${encodeURIComponent(recordId)}/cancel`, { method: 'PATCH' });
      } else if (action === 'start-session') {
        await API.request('/api/sessions/start', {
          method: 'POST',
          body: JSON.stringify({ bookingId: recordId })
        });
      } else if (action === 'complete-session') {
        await API.request(`/api/sessions/${encodeURIComponent(recordId)}/complete`, { method: 'PATCH' });
      } else if (action === 'read-notification') {
        await API.request(`/api/notifications/${encodeURIComponent(recordId)}/read`, { method: 'PATCH' });
      }
      await load();
    } catch (error) {
      button.disabled = false;
      window.alert(error.message || 'The request could not be completed.');
    }
  });

  await load();
});
