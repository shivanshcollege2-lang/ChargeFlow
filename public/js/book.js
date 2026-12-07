document.addEventListener('DOMContentLoaded', async () => {
  if (!API.token()) return location.assign('/login.html');
  const stationId = new URLSearchParams(location.search).get('station');
  const info = document.getElementById('station');
  const form = document.getElementById('form');
  const message = document.getElementById('msg');
  const submit = document.getElementById('submit');
  if (!stationId) {
    message.textContent = 'Choose a charging station before booking.';
    submit.disabled = true;
    return;
  }

  function addDetail(grid, value, label) {
    const box = document.createElement('div');
    box.className = 'detail-box';
    const bold = document.createElement('b');
    bold.textContent = value;
    const small = document.createElement('small');
    small.textContent = label;
    box.append(bold, small);
    grid.append(box);
  }

  try {
    const { station } = await API.request(`/api/stations/${encodeURIComponent(stationId)}`);
    const badge = document.createElement('span');
    const statusClass = ['Available', 'Busy', 'Maintenance'].includes(station.status) ? station.status.toLowerCase() : 'busy';
    badge.className = `badge ${statusClass}`;
    badge.textContent = station.status;
    const title = document.createElement('h1');
    title.textContent = station.name;
    const address = document.createElement('p');
    address.textContent = `${station.address}, ${station.city}`;
    const details = document.createElement('div');
    details.className = 'detail-grid';
    addDetail(details, station.power, 'Charging power');
    addDetail(details, station.connector, 'Connector');
    addDetail(details, `${station.availablePorts}/${station.totalPorts}`, 'Available ports');
    addDetail(details, `₹${station.pricePerKwh}/kWh`, 'Rate');
    info.replaceChildren(badge, title, address, details);

    if (station.status !== 'Available') submit.disabled = true;
    const today = new Date();
    const localDate = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    document.getElementById('date').value = localDate;
    document.getElementById('date').min = localDate;
    form.addEventListener('submit', async event => {
      event.preventDefault();
      submit.disabled = true;
      try {
        await API.request('/api/bookings', {
          method: 'POST',
          body: JSON.stringify({
            stationId,
            date: document.getElementById('date').value,
            time: document.getElementById('time').value,
            duration: Number(document.getElementById('duration').value)
          })
        });
        message.textContent = 'Booking confirmed. Redirecting...';
        setTimeout(() => location.assign('/dashboard.html'), 700);
      } catch (error) {
        message.textContent = error.message;
        submit.disabled = station.status !== 'Available';
      }
    });
  } catch (error) {
    message.textContent = error.message || 'Station details could not be loaded.';
    submit.disabled = true;
  }
});
