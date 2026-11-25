// The toolbar popup: every feature with a switch. The background applies a change to open Amp tabs.
const list = document.getElementById('features');
const status = document.getElementById('status');

function render({ updates, features }) {
  list.replaceChildren(
    ...features.map((f) => {
      const li = document.createElement('li');
      li.innerHTML = `<div class="text"><div class="title"></div><div class="description"></div></div>
        <label class="switch"><input type="checkbox" role="switch"><span></span></label>`;
      li.querySelector('.title').textContent = f.title;
      li.querySelector('.description').textContent = f.description;
      const input = li.querySelector('input');
      input.checked = f.on;
      input.setAttribute('aria-label', f.title);
      input.addEventListener('change', async () => {
        input.disabled = true;
        render(await chrome.runtime.sendMessage({ type: 'set', name: f.name, on: input.checked }));
      });
      return li;
    }),
  );
  if (!features.length) list.innerHTML = '<li class="empty">No features yet.</li>';
  status.hidden = updates;
  if (!updates) {
    status.innerHTML = '<button>Turn on updates</button>';
    status.querySelector('button').addEventListener('click', () => {
      chrome.tabs.create({ url: `chrome://extensions/?id=${chrome.runtime.id}` });
    });
  }
}

chrome.runtime.sendMessage({ type: 'list' }).then(render);
