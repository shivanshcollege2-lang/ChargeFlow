document.addEventListener('DOMContentLoaded', () => {
  if (API.token()) {
    document.getElementById('dashLink')?.classList.remove('hidden');
    document.getElementById('loginLink')?.classList.add('hidden');
  }

  const search = document.getElementById('search');
  const status = document.getElementById('status');
  const grid = document.getElementById('stationsGrid');

  function renderMessage(message) {
    const empty = document.createElement('div');
    empty.className = 'empty';
    empty.textContent = message;
    grid.replaceChildren(empty);
  }

  function renderStation(station) {
    const card = document.createElement('article');
    card.className = 'station-card';
    const top = document.createElement('div');
    top.className = 'station-top';
    const title = document.createElement('h3');
    title.textContent = station.name;
    const badge = document.createElement('span');
    badge.className = `badge ${['Available', 'Busy', 'Maintenance'].includes(station.status) ? station.status.toLowerCase() : 'busy'}`;
    badge.textContent = station.status;
    top.append(title, badge);

    const address = document.createElement('p');
    address.className = 'address';
    address.textContent = `${station.address}, ${station.city}`;
    const meta = document.createElement('div');
    meta.className = 'meta';
    [
      [station.power, 'Power'],
      [station.connector, 'Connector'],
      [`${station.availablePorts}/${station.totalPorts}`, 'Ports'],
      [`₹${station.pricePerKwh}/kWh`, 'Rate']
    ].forEach(([value, label]) => {
      const item = document.createElement('div');
      const bold = document.createElement('b');
      bold.textContent = value;
      const small = document.createElement('small');
      small.textContent = label;
      item.append(bold, small);
      meta.append(item);
    });

    const button = document.createElement('button');
    const unavailable = station.status !== 'Available';
    button.className = `btn ${unavailable ? 'btn-secondary' : 'btn-primary'}`;
    button.disabled = unavailable;
    button.textContent = unavailable ? 'Unavailable' : 'Book a slot';
    button.addEventListener('click', () => {
      if (!API.token()) return location.assign('/login.html');
      location.assign(`/book.html?station=${encodeURIComponent(station.id)}`);
    });
    card.append(top, address, meta, button);
    return card;
  }

  async function load() {
    const params = new URLSearchParams({ q: search.value.trim(), status: status.value });
    try {
      const { stations } = await API.request(`/api/stations?${params}`);
      if (!stations.length) return renderMessage('No stations match your search.');
      grid.replaceChildren(...stations.map(renderStation));
    } catch (error) {
      renderMessage(error.message || 'Stations could not be loaded. Please try again.');
    }
  }

  search.addEventListener('input', load);
  status.addEventListener('change', load);
  load();
});
