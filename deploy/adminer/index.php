<?php
// =========================================================
// Adminer de Quesito Hosting
// ---------------------------------------------------------
// Nginx solo deja llegar aquí a quien tiene la cookie que da el panel
// (auth_request → /api/adminer/auth). El panel responde con los datos
// de UNA base en la cabecera interna X-Quesito-Db, que Nginx pasa como
// QH_DB (nunca llega al navegador). Se entra solo a esa instancia: el
// servidor, usuario y contraseña del formulario se ignoran.
// =========================================================

function qh_db(): array {
  static $c = null;
  if ($c === null) {
    $raw = base64_decode($_SERVER['QH_DB'] ?? '', true);
    $c = $raw ? (json_decode($raw, true) ?: []) : [];
  }
  return $c;
}

$qh = qh_db();
if (empty($qh['server']) || empty($qh['user'])) {
  http_response_code(403);
  exit('Abre Adminer desde el panel (Bases de datos → Adminer).');
}

// Solo este servidor, aunque alguien edite la URL (dentro de él se
// puede usar cualquier base: toda la instancia es del panel)
foreach (['server', 'pgsql', 'sqlite', 'mssql', 'oracle', 'mongo', 'elastic'] as $k) {
  if (isset($_GET[$k]) && $_GET[$k] !== $qh['server']) $_GET[$k] = $qh['server'];
}

// Sin sesión de Adminer todavía: se inicia sola con los datos del panel
if (!isset($_POST['auth']) && (!isset($_GET['username']) || empty($_COOKIE['adminer_sid']))) {
  $_POST['auth'] = [
    'driver'   => $qh['driver'],
    'server'   => $qh['server'],
    'username' => $qh['user'],
    'password' => $qh['pass'],
    'db'       => $qh['db'],
    'permanent' => '',
  ];
}

function adminer_object() {
  class QuesitoAdminer extends \Adminer\Adminer {
    function name() { return 'Quesito · ' . htmlspecialchars(qh_db()['label'] ?? 'Adminer'); }
    // Siempre la base del panel, aunque alguien cambie la URL
    function credentials() { $c = qh_db(); return [$c['server'], $c['user'], $c['pass']]; }
    function login($login, $password) { return $login === qh_db()['user']; }
  }
  return new QuesitoAdminer;
}

include __DIR__ . '/adminer.php';
