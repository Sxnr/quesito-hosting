// Bloqueo de parpadeo: establece el tema antes del render
// (archivo aparte para no necesitar 'unsafe-inline' en la CSP)
(function () {
  try {
    var stored = sessionStorage.getItem('theme');
    var dark = stored ? stored === 'dark' : true; // por defecto oscuro
    document.documentElement.classList.toggle('dark', dark);
  } catch (e) {
    document.documentElement.classList.add('dark');
  }
})();
