'use strict';

const api = window.shellApi;
const params = new URLSearchParams(window.location.search);

const title = params.get('name') || '插件';
const icon = params.get('icon') || '🧩';
const logo = params.get('logo') || '';

document.title = `${title} · CookieTools`;

const tabTitle = document.getElementById('tabTitle');
const tabIcon = document.getElementById('tabIcon');
const titlebar = document.getElementById('titlebar');

tabTitle.textContent = title;
tabTitle.title = title;

if (logo) {
  const image = document.createElement('img');
  image.alt = '';
  image.src = logo;
  image.addEventListener('error', () => {
    image.remove();
    tabIcon.textContent = icon;
  });
  tabIcon.textContent = '';
  tabIcon.appendChild(image);
} else {
  tabIcon.textContent = icon;
}

document.getElementById('backButton').addEventListener('click', () => api.back());
document.getElementById('minimizeButton').addEventListener('click', () => api.minimize());
document.getElementById('maximizeButton').addEventListener('click', () => api.toggleMaximize());
document.getElementById('closeButton').addEventListener('click', () => api.close());
document.getElementById('tabClose').addEventListener('click', () => api.close());
document.getElementById('moreButton').addEventListener('click', () => api.menu());

titlebar.addEventListener('dblclick', (event) => {
  if (event.target.closest('button')) return;
  api.toggleMaximize();
});

window.addEventListener('keydown', (event) => {
  if (event.altKey && event.key === 'ArrowLeft') {
    event.preventDefault();
    api.back();
  } else if ((event.ctrlKey || event.metaKey) && String(event.key).toLowerCase() === 'w') {
    event.preventDefault();
    api.close();
  }
});
