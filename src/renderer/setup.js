// Token setup window: sends the secret to main, which checks and encrypts it.
document.getElementById('f').onsubmit = async (e) => {
  e.preventDefault();
  const save = document.getElementById('save');
  const msg = document.getElementById('msg');
  save.disabled = true;
  msg.textContent = 'Checking…';
  const res = await window.api.saveToken(document.getElementById('token').value);
  if (!res.ok) {
    msg.textContent = res.message;
    save.disabled = false;
  }
};
